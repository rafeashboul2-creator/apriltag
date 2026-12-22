/**
 * apriltag-worker.js — Official AprilTag 3 (tag36h11) WebAssembly Web Worker
 * Zero external dependencies / Zero CDN. Runs 100% offline.
 *
 * Message Contract (Main Thread -> Worker):
 *   { type: 'init', options?: { decimate?, sigma?, refineEdges?, maxDetections?, returnPose? } }
 *   { type: 'config', fx?, fy?, cx?, cy?, defaultTagSizeM?, tagSizes?: { [id]: sizeM }, decimate?, refineEdges?, maxDetections? }
 *   { type: 'detect', reqId, width, height, format: 'rgba'|'gray', buffer: ArrayBuffer, lockedId?: number|null }
 *   { type: 'destroy' }
 *
 * Message Contract (Worker -> Main Thread):
 *   { type: 'ready', version: 'tag36h11-wasm-1.1.1' }
 *   { type: 'result', reqId, detections: [{ id, corners, center, pose }], ms }
 *   { type: 'error', reqId?, message }
 */
'use strict';

if (typeof importScripts === 'function') {
  importScripts('./apriltag_wasm.js');
}

(function () {
  const WORKER_VERSION = 'tag36h11-wasm-1.1.1';
  const BUILTIN_PRELOAD_IDS = 30;
  const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

  let Module = null;
  let ready = false;
  let initializing = false;

  // Wrapped C functions
  let fnInit = null;
  let fnDestroy = null;
  let fnSetOpts = null;
  let fnSetPose = null;
  let fnSetBuf = null;
  let fnSetTagSize = null;
  let fnDetect = null;

  // Detector & camera state (dirty-checked to avoid redundant WASM calls)
  const opts = {
    decimate: 2.0,
    sigma: 0.0,
    nthreads: 1,
    refineEdges: 1,
    maxDetections: 0,
    returnPose: 1,
    returnSolutions: 0
  };

  let camFx = 0, camFy = 0, camCx = 0, camCy = 0;
  let defaultTagSizeM = 0.16;
  const configuredTagSizes = new Map(); // id -> sizeM currently set in WASM

  // Reusable scratch grayscale buffer (avoids per-frame GC allocation)
  let grayScratch = null;

  function postError(message, reqId) {
    self.postMessage({ type: 'error', reqId: reqId ?? null, message: String(message || 'Unknown worker error') });
  }

  function applyDetectorOptions() {
    if (!ready || !fnSetOpts) return;
    fnSetOpts(
      opts.decimate,
      opts.sigma,
      opts.nthreads,
      opts.refineEdges,
      opts.maxDetections,
      opts.returnPose,
      opts.returnSolutions
    );
  }

  function applyTagSize(id, sizeM) {
    if (!ready || !fnSetTagSize) return;
    const s = Number(sizeM);
    if (!Number.isFinite(s) || s <= 0.001 || s > 50) return;
    if (configuredTagSizes.get(id) === s) return;
    fnSetTagSize(id | 0, s);
    configuredTagSizes.set(id | 0, s);
  }

  function applyDefaultTagSizes(sizeM, overrides) {
    const def = Number(sizeM);
    if (Number.isFinite(def) && def > 0.001 && def <= 50) {
      defaultTagSizeM = def;
    }
    const ov = overrides && typeof overrides === 'object' ? overrides : null;
    const targetForId = (id) => {
      if (ov && Object.prototype.hasOwnProperty.call(ov, id)) {
        const s = Number(ov[id]);
        if (Number.isFinite(s) && s > 0.001 && s <= 50) return s;
      }
      return defaultTagSizeM;
    };
    for (let id = 0; id < BUILTIN_PRELOAD_IDS; id++) {
      applyTagSize(id, targetForId(id));
    }
    // Refresh any ID >= 30 previously configured (e.g. detected earlier or removed from overrides)
    for (const id of configuredTagSizes.keys()) {
      if (id >= BUILTIN_PRELOAD_IDS) {
        applyTagSize(id, targetForId(id));
      }
    }
    if (ov) {
      for (const k of Object.keys(ov)) {
        const id = Number(k);
        const s = Number(ov[k]);
        if (Number.isInteger(id) && id >= 0 && id < 587 && Number.isFinite(s) && s > 0.001 && s <= 50) {
          applyTagSize(id, s);
        }
      }
    }
  }

  function applyCameraInfo(fx, fy, cx, cy) {
    if (!ready || !fnSetPose) return;
    const nFx = Number(fx), nFy = Number(fy), nCx = Number(cx), nCy = Number(cy);
    if (!Number.isFinite(nFx) || !Number.isFinite(nFy) || nFx <= 1 || nFy <= 1) return;
    if (nFx === camFx && nFy === camFy && nCx === camCx && nCy === camCy) return;
    camFx = nFx; camFy = nFy; camCx = nCx; camCy = nCy;
    fnSetPose(camFx, camFy, camCx, camCy);
  }

  function decodeWasmJson(strJsonPtr) {
    if (!strJsonPtr) return [];
    const len = Module.getValue(strJsonPtr, 'i32');
    if (len <= 0) return [];
    const strPtr = Module.getValue(strJsonPtr + 4, 'i32');
    const view = new Uint8Array(Module.HEAPU8.buffer, strPtr, len);
    let jsonStr;
    if (textDecoder) {
      jsonStr = textDecoder.decode(view);
    } else {
      let s = '';
      for (let i = 0; i < len; i++) s += String.fromCharCode(view[i]);
      jsonStr = s;
    }
    if (!jsonStr) return [];
    return JSON.parse(jsonStr);
  }

  function rgbaToGray(rgba, pixelCount) {
    if (!grayScratch || grayScratch.length < pixelCount) {
      grayScratch = new Uint8Array(pixelCount);
    }
    const out = grayScratch;
    // Fast integer luminance approximation: (77*R + 150*G + 29*B) >> 8
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      out[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    return out.subarray(0, pixelCount);
  }

  function normalizeDetections(rawDets, lockedId) {
    if (!Array.isArray(rawDets) || rawDets.length === 0) return [];
    const out = [];
    for (let i = 0; i < rawDets.length; i++) {
      const d = rawDets[i];
      if (!d || typeof d.id !== 'number' || !Array.isArray(d.corners) || d.corners.length !== 4) continue;
      if (lockedId !== null && lockedId !== undefined && lockedId >= 0 && d.id !== lockedId) continue;

      // Official AprilTag WASM returns corners in [BL, BR, TR, TL] order.
      // Normalize to app standard [TL, TR, BR, BL] for exact compatibility with overlay & pose solver.
      const c = d.corners;
      const corners = [
        [c[3].x, c[3].y],
        [c[2].x, c[2].y],
        [c[1].x, c[1].y],
        [c[0].x, c[0].y]
      ];
      const center = d.center ? [d.center.x, d.center.y] : [
        (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) * 0.25,
        (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) * 0.25
      ];

      let pose = null;
      if (d.pose && Array.isArray(d.pose.R) && Array.isArray(d.pose.t)) {
        // If tag ID was not pre-configured (>29) and differs from WASM default (0.15m), scale t linearly
        const usedSize = Number(d.pose.size) || 0.15;
        const targetSize = configuredTagSizes.has(d.id) ? configuredTagSizes.get(d.id) : defaultTagSizeM;
        const scale = (usedSize > 0 && Math.abs(usedSize - targetSize) > 1e-6) ? (targetSize / usedSize) : 1.0;
        if (scale !== 1.0) {
          // Pre-register this ID for subsequent frames so future frames need zero scaling
          applyTagSize(d.id, targetSize);
        }
        // Official apriltag_wasm serializes R transposed (column-major); normalize to standard row-major R_tag_to_cam.
        const rawR = d.pose.R;
        const R = (rawR.length === 3 && Array.isArray(rawR[0]) && Array.isArray(rawR[1]) && Array.isArray(rawR[2]))
          ? [
              [rawR[0][0], rawR[1][0], rawR[2][0]],
              [rawR[0][1], rawR[1][1], rawR[2][1]],
              [rawR[0][2], rawR[1][2], rawR[2][2]]
            ]
          : rawR;
        pose = {
          size: targetSize,
          R,
          t: [d.pose.t[0] * scale, d.pose.t[1] * scale, d.pose.t[2] * scale],
          e: Number(d.pose.e) || 0
        };
      }

      out.push({
        id: d.id,
        hamming: 0,
        corners,
        center,
        pose
      });
    }
    return out;
  }

  function handleInit(msg) {
    if (ready) {
      self.postMessage({ type: 'ready', version: WORKER_VERSION });
      return;
    }
    if (initializing) return;
    initializing = true;

    if (msg.options && typeof msg.options === 'object') {
      if (Number.isFinite(msg.options.decimate)) opts.decimate = msg.options.decimate;
      if (Number.isFinite(msg.options.sigma)) opts.sigma = msg.options.sigma;
      if (Number.isFinite(msg.options.refineEdges)) opts.refineEdges = msg.options.refineEdges ? 1 : 0;
      if (Number.isFinite(msg.options.maxDetections)) opts.maxDetections = msg.options.maxDetections | 0;
      if (msg.options.returnPose !== undefined) opts.returnPose = msg.options.returnPose ? 1 : 0;
    }

    const wasmFactory = (typeof self !== 'undefined' && self.AprilTagWasm)
      ? self.AprilTagWasm
      : (typeof AprilTagWasm !== 'undefined' ? AprilTagWasm : null);

    if (typeof wasmFactory !== 'function') {
      initializing = false;
      postError('AprilTagWasm loader not found');
      return;
    }

    const moduleConfig = {};
    if (msg.wasmBinary) {
      moduleConfig.wasmBinary = msg.wasmBinary;
    } else {
      moduleConfig.locateFile = function (path) {
        return './' + path;
      };
    }

    wasmFactory(moduleConfig).then(function (mod) {
      Module = mod;
      fnInit = Module.cwrap('atagjs_init', 'number', []);
      fnDestroy = Module.cwrap('atagjs_destroy', 'number', []);
      fnSetOpts = Module.cwrap('atagjs_set_detector_options', 'number', ['number', 'number', 'number', 'number', 'number', 'number', 'number']);
      fnSetPose = Module.cwrap('atagjs_set_pose_info', 'number', ['number', 'number', 'number', 'number']);
      fnSetBuf = Module.cwrap('atagjs_set_img_buffer', 'number', ['number', 'number', 'number']);
      fnSetTagSize = Module.cwrap('atagjs_set_tag_size', null, ['number', 'number']);
      fnDetect = Module.cwrap('atagjs_detect', 'number', []);

      fnInit();
      ready = true;
      initializing = false;
      applyDetectorOptions();
      applyDefaultTagSizes(defaultTagSizeM, null);
      self.postMessage({ type: 'ready', version: WORKER_VERSION });
    }).catch(function (err) {
      initializing = false;
      postError('WASM init failed: ' + (err && err.message ? err.message : String(err)));
    });
  }

  function handleConfig(msg) {
    if (!ready) return;
    let optsChanged = false;
    if (Number.isFinite(msg.decimate) && msg.decimate !== opts.decimate) {
      opts.decimate = Math.max(1.0, Math.min(4.0, msg.decimate));
      optsChanged = true;
    }
    if (Number.isFinite(msg.refineEdges)) {
      const re = msg.refineEdges ? 1 : 0;
      if (re !== opts.refineEdges) {
        opts.refineEdges = re;
        optsChanged = true;
      }
    }
    if (Number.isFinite(msg.maxDetections)) {
      const md = Math.max(0, msg.maxDetections | 0);
      if (md !== opts.maxDetections) {
        opts.maxDetections = md;
        optsChanged = true;
      }
    }
    if (optsChanged) applyDetectorOptions();

    if (msg.fx !== undefined && msg.fy !== undefined && msg.cx !== undefined && msg.cy !== undefined) {
      applyCameraInfo(msg.fx, msg.fy, msg.cx, msg.cy);
    }
    if (msg.defaultTagSizeM !== undefined || msg.tagSizes !== undefined) {
      applyDefaultTagSizes(
        msg.defaultTagSizeM !== undefined ? msg.defaultTagSizeM : defaultTagSizeM,
        msg.tagSizes
      );
    }
  }

  function handleDetect(msg) {
    const reqId = msg.reqId ?? 0;
    if (!ready) {
      postError('Worker not initialized', reqId);
      return;
    }
    const w = msg.width | 0;
    const h = msg.height | 0;
    if (w < 16 || h < 16 || w > 4096 || h > 4096 || !msg.buffer) {
      self.postMessage({ type: 'result', reqId, detections: [], ms: 0 });
      return;
    }

    const t0 = performance.now();
    try {
      // Optional inline config updates to avoid extra round-trip messages
      if (msg.fx !== undefined) applyCameraInfo(msg.fx, msg.fy, msg.cx, msg.cy);
      if (msg.defaultTagSizeM !== undefined || msg.tagSizes !== undefined) {
        applyDefaultTagSizes(msg.defaultTagSizeM ?? defaultTagSizeM, msg.tagSizes);
      }

      const pixelCount = w * h;
      let gray;
      if (msg.format === 'gray') {
        gray = new Uint8Array(msg.buffer, 0, Math.min(msg.buffer.byteLength, pixelCount));
        if (gray.length < pixelCount) {
          self.postMessage({ type: 'result', reqId, detections: [], ms: 0 });
          return;
        }
      } else {
        const rgba = new Uint8Array(msg.buffer);
        if (rgba.length < pixelCount * 4) {
          self.postMessage({ type: 'result', reqId, detections: [], ms: 0 });
          return;
        }
        gray = rgbaToGray(rgba, pixelCount);
      }

      const imgBufPtr = fnSetBuf(w, h, w);
      Module.HEAPU8.set(gray, imgBufPtr);
      const ptr = fnDetect();
      const rawDets = decodeWasmJson(ptr);
      const detections = normalizeDetections(rawDets, msg.lockedId);
      const ms = performance.now() - t0;

      self.postMessage({ type: 'result', reqId, detections, ms });
    } catch (err) {
      postError('Detect error: ' + (err && err.message ? err.message : String(err)), reqId);
    }
  }

  function handleDestroy() {
    if (ready && fnDestroy) {
      try { fnDestroy(); } catch (_) {}
    }
    ready = false;
    grayScratch = null;
    configuredTagSizes.clear();
  }

  self.onmessage = function (ev) {
    const msg = ev && ev.data;
    if (!msg || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'init': handleInit(msg); break;
      case 'config': handleConfig(msg); break;
      case 'detect': handleDetect(msg); break;
      case 'destroy': handleDestroy(); break;
      default: break;
    }
  };
})();
