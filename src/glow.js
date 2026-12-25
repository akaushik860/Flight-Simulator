// The finishing pass of the High graphics level: bright things glow, and colours get a little more depth.
// It works on the finished picture, so everything else draws the same at every level.
import * as THREE from 'three';

const pass = (uniforms, body) => new THREE.ShaderMaterial({
  uniforms, depthTest: false, depthWrite: false, toneMapped: false,
  vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D map; ${body}`,
});

export class Glow {
  constructor() {
    this.size = new THREE.Vector2();
    this.camera = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.pick = pass({ map: { value: null }, dot: { value: new THREE.Vector2() } }, `uniform vec2 dot;
      void main(){ vec3 c = vec3(0.);
        for (int i = 0; i < 4; i++) c += texture2D(map, vUv + dot * (vec2(i & 1, i >> 1) * 2. - 1.)).rgb * .25;
        float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(.8, 1., l), 1.); }`);
    this.blur = pass({ map: { value: null }, dot: { value: new THREE.Vector2() } }, `uniform vec2 dot;
      void main(){ vec3 c = texture2D(map, vUv).rgb * .227;
        c += (texture2D(map, vUv + dot * 1.385).rgb + texture2D(map, vUv - dot * 1.385).rgb) * .316;
        c += (texture2D(map, vUv + dot * 3.231).rgb + texture2D(map, vUv - dot * 3.231).rgb) * .0703;
        gl_FragColor = vec4(c, 1.); }`);
    this.mix = pass({ map: { value: null }, near: { value: null }, wide: { value: null }, amount: { value: 0.3 } }, `uniform sampler2D near, wide; uniform float amount;
      void main(){ vec3 c = texture2D(map, vUv).rgb, g = (texture2D(near, vUv).rgb * .45 + texture2D(wide, vUv).rgb * .55) * amount;
        c = 1. - (1. - c) * (1. - min(g, 1.));
        c = mix(c, c * c * (3. - 2. * c), .2 * smoothstep(.0, .25, dot(c, vec3(.33))));
        c = mix(vec3(dot(c, vec3(.299, .587, .114))), c, 1.1);
        vec2 q = vUv - .5; c *= 1. - dot(q, q) * .22;
        gl_FragColor = vec4(c, 1.); }`);
  }

  #make(w, h) {
    this.dispose();
    this.size.set(w, h);
    this.copy = new THREE.FramebufferTexture(w, h);
    this.copy.magFilter = this.copy.minFilter = THREE.LinearFilter;
    this.steps = [4, 16].map((k) => [0, 1].map(() => new THREE.WebGLRenderTarget(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)), { depthBuffer: false })));
  }

  #draw(renderer, material, map, target, dx = 0, dy = 0) {
    material.uniforms.map.value = map;
    material.uniforms.dot?.value.set(dx, dy);
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quad, this.camera);
  }

  // Call right after the picture is drawn. `amount` is how strongly bright things glow.
  apply(renderer, amount) {
    const { width: w, height: h } = renderer.domElement;
    if (this.size.x !== w || this.size.y !== h) this.#make(w, h);
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.copyFramebufferToTexture(this.copy);
    const [[a, b], [c, d]] = this.steps;
    this.#draw(renderer, this.pick, this.copy, a, 1 / w, 1 / h);
    this.#draw(renderer, this.blur, a.texture, b, 1 / a.width, 0);
    this.#draw(renderer, this.blur, b.texture, a, 0, 1 / a.height);
    this.#draw(renderer, this.blur, a.texture, c, 1 / c.width, 0);
    this.#draw(renderer, this.blur, c.texture, d, 0, 1 / c.height);
    this.#draw(renderer, this.blur, d.texture, c, 2.2 / c.width, 0);
    this.#draw(renderer, this.blur, c.texture, d, 0, 2.2 / c.height);
    Object.assign(this.mix.uniforms.near, { value: a.texture });
    Object.assign(this.mix.uniforms.wide, { value: d.texture });
    this.mix.uniforms.amount.value = amount;
    this.#draw(renderer, this.mix, this.copy, null);
    renderer.shadowMap.autoUpdate = shadows;
  }

  dispose() {
    this.copy?.dispose();
    for (const t of this.steps?.flat() ?? []) t.dispose();
    this.copy = this.steps = null;
    this.size.set(0, 0);
  }
}
