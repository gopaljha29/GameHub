// Lets tests import game modules that say `import 'three'`, using the copy the game ships.
import { registerHooks } from 'node:module';
const three = new URL('../public/vendor/three/three.module.js', import.meta.url).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'three' ? { url: three, shortCircuit: true } : next(spec, ctx)) });
