import { useEffect, useRef } from "react";

/**
 * The artwork behind the home page: a black hole and the fiery disk round it,
 * among stars. A WebGL shader follows light as the hole bends it, and dithers
 * the result (ordered, 8×8 Bayer) into dots: oranges for the disk, the page's
 * ink for the stars. It is too big for the page's top right corner, which
 * crops it, and it thins out towards the left and the bottom, where the
 * content is: the fade is part of the picture (fewer dots), not a mask.
 *
 * Drawn one "cell" per canvas pixel and scaled up unsmoothed, so it costs
 * little. The clock is the document's, so every mount (the page, and its card
 * beside a post) shows the same frame. Sized and placed by .dither-art in
 * app.css.
 */
export function DitherArt() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current!;
    const holder = box.current!;
    // Kept after drawing, so the glass over the page can refract it.
    const gl = el.getContext("webgl", {
      antialias: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: true,
    });
    if (!gl) return;

    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    let uniforms: Record<"res" | "cell" | "time" | "ink" | "dark", WebGLUniformLocation | null> | null = null;
    let program: WebGLProgram | null = null;
    let cell = CELL;
    let frame = 0;
    let last = 0;
    let visible = false;

    const setup = () => {
      program = link(gl);
      if (!program) return;
      gl.useProgram(program);
      // One triangle that covers the canvas.
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      uniforms = {
        res: gl.getUniformLocation(program, "uRes"),
        cell: gl.getUniformLocation(program, "uCell"),
        time: gl.getUniformLocation(program, "uTime"),
        ink: gl.getUniformLocation(program, "uInk"),
        dark: gl.getUniformLocation(program, "uDark"),
      };
    };

    const draw = () => {
      if (!uniforms || gl.isContextLost()) return;
      const ink = getComputedStyle(holder).color.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
      gl.viewport(0, 0, el.width, el.height);
      gl.uniform2f(uniforms.res, el.width, el.height);
      gl.uniform1f(uniforms.cell, cell);
      gl.uniform1f(uniforms.time, performance.now() / 1000);
      gl.uniform3f(uniforms.ink, ink[0] / 255, ink[1] / 255, ink[2] / 255);
      gl.uniform1f(uniforms.dark, scheme.matches ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    // A cell is a whole number of device pixels, so the dots stay even.
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      cell = Math.max(1, Math.round(CELL * dpr)) / dpr;
      const cols = Math.ceil(holder.clientWidth / cell);
      const rows = Math.ceil(holder.clientHeight / cell);
      // Hidden (on phones, see app.css): nothing is compiled or drawn.
      if (!cols || !rows) return;
      if (!program) setup();
      if (el.width !== cols) el.width = cols;
      if (el.height !== rows) el.height = rows;
      el.style.width = `${cols * cell}px`;
      el.style.height = `${rows * cell}px`;
      draw();
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < FRAME_MS) return;
      last = now;
      draw();
    };
    // Runs only while on screen; with reduced motion it stays a still.
    const run = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (visible && !reduceMotion.matches) frame = requestAnimationFrame(tick);
    };

    const lost = (event: Event) => {
      event.preventDefault();
      uniforms = null;
    };
    const restored = () => {
      setup();
      draw();
    };

    resize();
    const sizes = new ResizeObserver(resize);
    sizes.observe(holder);
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      run();
    });
    seen.observe(holder);
    el.addEventListener("webglcontextlost", lost);
    el.addEventListener("webglcontextrestored", restored);
    reduceMotion.addEventListener("change", run);
    scheme.addEventListener("change", draw);

    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      seen.disconnect();
      el.removeEventListener("webglcontextlost", lost);
      el.removeEventListener("webglcontextrestored", restored);
      reduceMotion.removeEventListener("change", run);
      scheme.removeEventListener("change", draw);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <div ref={box} className="dither-art" aria-hidden>
      <canvas ref={canvas} />
    </div>
  );
}

/** The size of a dot, in CSS pixels (rounded to whole device pixels). */
const CELL = 3;
/** It moves slowly: 30 frames a second is plenty. */
const FRAME_MS = 1000 / 30 - 2;

function link(gl: WebGLRenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      console.error(gl.getShaderInfoLog(shader));
      return null;
    }
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  return program;
}

const VERTEX = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Lengths on screen are in units of the artwork's height, measured from its
// top right corner: x runs left (negative), y runs down (negative). Lengths
// in space are in units of the hole's radius.
const FRAGMENT = `
precision highp float;
uniform vec2 uRes;   // the canvas, in cells
uniform float uCell; // a cell, in CSS pixels
uniform float uTime;
uniform vec3 uInk;
uniform float uDark; // 1 on a dark page

const vec2 CENTRE = vec2(-0.21, -0.23); // near the corner: the hole is cropped
const float SCALE = 0.1;   // the hole's radius on screen
const float ROLL = 0.3;      // the disk's near arm dips towards the content
const float CAM_DIST = 16.0;
const float CAM_RISE = 0.11; // radians above the disk's plane
const float DISK_IN = 2.6;
const float DISK_OUT = 10.0;
const int STEPS = 150;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash(vec2(i, 3.0)), hash(vec2(i + 1.0, 3.0)), f);
}

// Ordered dither thresholds, 8x8.
float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x / 2.0 + a.y * a.y * 0.75);
}
float bayer8(vec2 a) {
  return (bayer2(0.25 * a) * 0.25 + bayer2(0.5 * a)) * 0.25 + bayer2(a);
}

// The disk's glow where a ray crosses it: x is how bright, y how hot.
vec2 disk(vec3 hit, vec3 vel) {
  float rr = length(hit.xz);
  float edge = smoothstep(DISK_IN, DISK_IN + 0.5, rr) * smoothstep(DISK_OUT, DISK_OUT - 5.0, rr);
  if (edge <= 0.0) return vec2(0.0);
  float heat = pow(DISK_IN / rr, 1.1);
  // Streaks: rings of gas drifting inwards, each lumpy along its length,
  // the lumps carried round the hole.
  float lanes = 0.4 + 0.6 * smoothstep(0.2, 0.8, noise(rr * 2.6 + uTime * 0.07));
  float turn = atan(hit.z, hit.x) - uTime * 0.16;
  float phase = 6.2832 * noise(rr * 5.0);
  float lumps = 0.62 + 0.25 * sin(3.0 * turn + phase) + 0.13 * sin(7.0 * turn - 2.0 * phase);
  // Gas coming towards us is brighter than gas going away.
  vec3 flow = normalize(vec3(-hit.z, 0.0, hit.x));
  float beam = pow(1.0 - 0.5 * dot(flow, normalize(vel)), 2.5);
  return vec2(edge * pow(heat, 1.4) * lanes * lumps * beam * 2.6, heat);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  float height = uRes.y * uCell;
  // From the top right corner, in CSS pixels, then in heights.
  vec2 px = (vec2(uRes.x, uRes.y) - cell - 0.5) * uCell;
  vec2 q = (-px / height - CENTRE) / SCALE;
  vec2 s = vec2(cos(ROLL) * q.x + sin(ROLL) * q.y, -sin(ROLL) * q.x + cos(ROLL) * q.y);

  // A ray of light from the eye, bent by the hole as it goes. The disk lies
  // flat (y = 0); bent rays meet it again behind the hole, which is what
  // lifts its far side into an arc over the top and tucks one underneath.
  vec3 pos = vec3(0.0, sin(CAM_RISE), -cos(CAM_RISE)) * CAM_DIST;
  vec3 fw = normalize(-pos);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 vel = normalize(fw * CAM_DIST + rt * s.x + cross(fw, rt) * s.y);
  vec3 spin = cross(pos, vel);
  float h2 = dot(spin, spin);

  float light = 0.0;
  float heat = 0.0;
  float veil = 0.0; // how much the disk already hides what is behind
  float fell = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float r2 = dot(pos, pos);
    if (r2 < 1.0) {
      fell = 1.0;
      break;
    }
    if (r2 > 500.0 && dot(pos, vel) > 0.0) break;
    float dt = clamp(0.07 * sqrt(r2), 0.03, 1.2);
    vel += -1.5 * h2 * pos / (r2 * r2 * sqrt(r2)) * dt;
    vec3 next = pos + vel * dt;
    if (pos.y * next.y < 0.0) {
      vec2 glow = disk(mix(pos, next, pos.y / (pos.y - next.y)), vel);
      light += (1.0 - veil) * glow.x;
      heat = max(heat, glow.y * (1.0 - veil));
      veil += (1.0 - veil) * min(glow.x * 1.4, 0.9);
    }
    // A haze of light close in, thickest round the photon ring.
    light += 0.03 * dt / (r2 * r2) * (1.0 - veil);
    pos = next;
  }

  // Thinning out to the left and to the bottom.
  float left = px.x / (uRes.x * uCell);
  float down = px.y / height;
  float fade = (1.0 - smoothstep(0.3, 0.8, left)) * (1.0 - smoothstep(0.45, 0.95, down));

  // Faint tones dither into a sparse, even grid: let them go instead.
  float v = (1.0 - exp(-light * 1.25)) * fade - 0.07 * (1.0 - fade);
  float threshold = bayer8(cell) + 0.008;
  float on = step(threshold, v);

  // Fire: on a dark page deep orange up to nearly white, on paper the other
  // way, amber deepening to burnt orange, so the brightest is the boldest.
  float k = clamp(0.75 * v + 0.45 * heat - 0.15, 0.0, 1.0);
  vec3 fire = uDark > 0.5
    ? mix(mix(vec3(0.76, 0.2, 0.03), vec3(0.98, 0.45, 0.09), smoothstep(0.0, 0.45, k)), vec3(1.0, 0.93, 0.78), smoothstep(0.45, 1.0, k))
    : mix(mix(vec3(0.99, 0.6, 0.2), vec3(0.93, 0.36, 0.04), smoothstep(0.0, 0.45, k)), vec3(0.6, 0.18, 0.02), smoothstep(0.45, 1.0, k));
  vec3 colour = fire;

  // The hole itself: nothing on a dark page, solid ink on paper.
  float hole = fell * (1.0 - veil) * (1.0 - uDark) * step(threshold, 1.2 * fade - 0.07 * (1.0 - fade));
  if (on < 0.5 && hole > 0.5) {
    on = 1.0;
    colour = uInk;
  }

  // Stars: lone dots that twinkle.
  float seed = hash(cell + 7.0);
  float twinkle = 0.5 + 0.5 * sin(uTime * (0.6 + 2.0 * fract(seed * 91.0)) + seed * 400.0);
  float star = step(0.9972, seed) * step(0.4, twinkle * fade) * (1.0 - fell) * step(light, 0.02);
  if (on < 0.5 && star > 0.5) {
    on = 1.0;
    colour = uInk;
  }

  gl_FragColor = vec4(colour, 1.0) * on;
}`;
