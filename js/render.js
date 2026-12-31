// Draws every player's view, then adds glow, tone mapping and smoothing in one pass
// over the whole screen. One shared pass keeps split screen and phones fast.
import * as THREE from 'three';
import { EffectComposer, EffectPass, Pass, BloomEffect, ToneMappingEffect, ToneMappingMode, SMAAEffect, SMAAPreset } from '../vendor/postprocessing/index.js';

class ViewsPass extends Pass {
  constructor(draw) { super('ViewsPass'); this.needsSwap = false; this.draw = draw; }
  render(renderer, input) {
    renderer.setRenderTarget(input);
    this.draw(input);
    input.scissorTest = false;
    input.viewport.set(0, 0, input.width, input.height);
  }
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.autoClear = false;
  let composer = null, views = [], scene = null, before = () => {}, W = 1, H = 1;

  // target is the composer's buffer, or null when drawing straight to the screen.
  function drawViews(target) {
    const k = target ? target.width / W : 1;
    if (!target) renderer.setScissorTest(true);
    for (const v of views) {
      if (!v.rect) continue;
      before(v);
      const r = v.rect;
      const box = [r.x * k, (H - r.y - r.h) * k, r.w * k, r.h * k];
      if (target) {
        target.viewport.set(...box);
        target.scissor.set(...box);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
      } else { renderer.setViewport(...box); renderer.setScissor(...box); }
      renderer.clear();
      renderer.render(v.scene || scene, v.camera);
    }
    if (!target) { renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); }
  }

  function configure(quality) {
    if (composer) composer.dispose();
    composer = null;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = quality !== 'low';
    if (quality === 'low') return;
    renderer.toneMapping = THREE.NoToneMapping;
    composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: quality === 'high' ? 4 : 0 });
    composer.addPass(new ViewsPass(drawViews));
    const effects = [new BloomEffect({ mipmapBlur: true, luminanceThreshold: 0.95, luminanceSmoothing: 0.2, intensity: 0.75, radius: 0.72, levels: quality === 'high' ? 7 : 5 })];
    if (quality !== 'high') effects.push(new SMAAEffect({ preset: SMAAPreset.LOW }));
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    composer.addPass(new EffectPass(new THREE.PerspectiveCamera(), ...effects));
  }

  return {
    renderer, configure,
    setSize(w, h, pixelRatio) {
      W = w; H = h;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(w, h, false);
      if (composer) composer.setSize(w, h, false);
    },
    // beforeView runs before each view is drawn, to place its camera and sun.
    render(sceneNow, viewsNow, dt, beforeView) {
      scene = sceneNow; views = viewsNow; before = beforeView;
      renderer.setViewport(0, 0, W, H);
      if (composer) composer.render(dt); else drawViews(null);
    },
  };
}
