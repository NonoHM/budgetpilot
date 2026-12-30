#!/usr/bin/env node
// Render a small lit scene to one image, once, with the browser of Playwright.
//   render.mjs <scene.glsl> <out.webp> [--size 1600x1200] [--light x,y,z] [--t 0] [--samples 2] [--clear]
// The scene file says what is there; this file holds the light, the shadows, the reflections and the grain.
// Colours in the scene are the ones you see on the screen, from 0 to 1.
// --light moves the main light: two renders of one scene are one object under two lights.
// --t gives the scene its number `t`: a blind half open, a needle at its end.
// --clear leaves the background transparent. Exit 1 with the compiler's message when the scene is wrong.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, otherwise) => (argv.includes(name) ? argv.splice(argv.indexOf(name), 2)[1] : otherwise);
const [width, height] = flag('--size', '1600x1200').split('x').map(Number);
const light = flag('--light', '-3,5,3').split(',').map(Number);
const t = Number(flag('--t', '0'));
const samples = Number(flag('--samples', '2'));
const clear = argv.includes('--clear');
const [file, out] = argv.filter((a) => a !== '--clear');
if (!file || !out || !(width > 0 && height > 0) || light.length !== 3 || [t, samples, ...light].some(Number.isNaN)) {
	console.error('usage: render.mjs <scene.glsl> <out.webp> [--size 1600x1200] [--light x,y,z] [--t 0] [--samples 2] [--clear]');
	process.exit(2);
}

const HEAD = `#version 300 es
precision highp float;
uniform vec2 size, corner; uniform vec3 sun; uniform float seed, t; uniform bool clear;
out vec4 color;
struct Material { vec3 color; float rough, metal, glow; };
float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
	return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
		mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.; a *= .5; } return s; }
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float ball(vec3 p, float r) { return length(p) - r; }
float box(vec3 p, vec3 half_, float round_) { vec3 q = abs(p) - half_ + round_; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - round_; }
float rod(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.)) - r; }
float drum(vec3 p, float r, float half_, float round_) { vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, half_) + round_; return min(max(d.x, d.y), 0.) + length(max(d, 0.)) - round_; }
float ring(vec3 p, float r, float thick) { return length(vec2(length(p.xz) - r, p.y)) - thick; }
float melt(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
vec2 nearest(vec2 a, vec2 b) { return a.x < b.x ? a : b; }
`;
const TAIL = `
vec3 normalAt(vec3 p) { vec2 e = vec2(1, -1) * .0007; return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x + e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x); }
vec2 march(vec3 o, vec3 d) { float t = .02; for (int i = 0; i < 160; i++) { vec2 h = map(o + d * t); if (h.x < .0005 * t) return vec2(t, h.y); t += h.x * .85; if (t > 40.) break; } return vec2(-1); }
float shadow(vec3 o, vec3 d, float far) { float k = 1., t = .02; for (int i = 0; i < 60; i++) { float h = map(o + d * t).x; k = min(k, .5 + .5 * h / (SOFT * t)); if (k < 0.) break; t += clamp(h, .01, .3); if (t > far) break; } k = max(k, 0.); return k * k * (3. - 2. * k); }
float open_(vec3 p, vec3 n) { float s = 0., w = 1.; for (int i = 1; i < 6; i++) { float h = .06 * float(i); s += w * (h - map(p + n * h).x); w *= .72; } return clamp(1. - 1.6 * s, 0., 1.); }
vec3 deep(vec3 c) { return pow(c, vec3(2.2)); }
/** What the eye sees of an amount of light. */
vec3 seen(vec3 c) { c = clamp((c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14), 0., 1.); return pow(c, vec3(1. / 2.2)); }
/** The room: what a surface reflects and what lights its shade side. */
vec3 room(vec3 d) { vec3 l = normalize(sun); float soft = smoothstep(.75, .98, dot(d, l)); return deep(mix(SHADE, SKY, .5 + .5 * d.y)) + deep(LIGHT) * soft * 1.4; }
vec3 lit(vec3 p, vec3 d, vec3 n, Material m, float quick) {
	m.color = deep(m.color);
	vec3 to = sun - p, l = normalize(to), h = normalize(l - d);
	float nl = max(dot(n, l), 0.), nh = max(dot(n, h), 0.), nv = max(dot(n, -d), .001);
	float a = max(m.rough * m.rough, .003), den = nh * nh * (a * a - 1.) + 1.;
	vec3 f0 = mix(vec3(.04), m.color, m.metal), f = f0 + (1. - f0) * pow(1. - max(dot(h, -d), 0.), 5.);
	float s = nl > 0. ? shadow(p + n * .004, l, length(to)) : 0.;
	vec3 spec = f * a * a / (3.1416 * den * den) / (4. * mix(nl, 1., .3) * mix(nv, 1., .3) + .05);
	float ao = quick > .5 ? 1. : open_(p, n);
	vec3 c = (m.color * (1. - m.metal) + spec) * deep(LIGHT) * nl * s * 2.2;
	c += m.color * (1. - m.metal) * deep(mix(SHADE, SKY, .5 + .5 * n.y)) * ao;
	vec3 fr = f0 + (1. - f0) * pow(1. - nv, 5.) * (1. - m.rough);
	c += fr * room(mix(reflect(d, n), n, m.rough * .7)) * ao * (1. - m.rough * .6);
	return c + m.color * m.glow;
}
void main() {
	vec3 sum = vec3(0); float cover = 0.;
	for (int j = 0; j < SAMPLES; j++) for (int i = 0; i < SAMPLES; i++) {
		vec2 uv = (2. * (gl_FragCoord.xy + corner + (vec2(i, j) + .5) / float(SAMPLES)) - size) / size.y;
		vec3 w = normalize(LOOK - EYE), u = normalize(cross(w, vec3(0, 1, 0))), v = cross(u, w), d = normalize(uv.x * u + uv.y * v + LENS * w);
		vec2 hit = march(EYE, d); vec3 c = background(d, uv);
		if (hit.x > 0.) {
			vec3 p = EYE + d * hit.x, n = normalAt(p); Material m = material(hit.y, p);
			c = lit(p, d, n, m, 0.);
			if (m.rough < .35) { vec3 r = reflect(d, n); vec2 again = march(p + n * .01, r); if (again.x > 0.) { vec3 q = p + n * .01 + r * again.x; vec3 f0 = mix(vec3(.04), deep(m.color), m.metal);
				c += (f0 + (1. - f0) * pow(1. - max(dot(n, -d), 0.), 5.)) * (lit(q, r, normalAt(q), material(again.y, q), 1.) - room(r)) * (1. - m.rough / .35) * .9; } }
			c = mix(background(d, uv), seen(max(c, 0.)), exp(-HAZE * hit.x)); cover += 1.;
		}
		sum += c;
	}
	float n = float(SAMPLES * SAMPLES); vec3 c = sum / n;
	c += (hash(vec3(gl_FragCoord.xy + corner, seed)) - .5) * GRAIN;
	float alpha = clear ? cover / n : 1.; color = vec4(c * alpha, alpha);
}`;

let chromium;
try {
	({ chromium } = createRequire(join(process.cwd(), 'x.js'))('playwright'));
} catch {
	console.error('Playwright is not installed here. Run this from a project that has it, or draw the picture in CSS and SVG.');
	process.exit(1);
}
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
	const page = await browser.newPage();
	const url = await page.evaluate(async ([head, scene, tail, width, height, light, t, clear]) => {
		const TILE = 200;
		const work = new OffscreenCanvas(TILE, TILE), gl = work.getContext('webgl2', { preserveDrawingBuffer: true });
		if (!gl) throw new Error('this browser has no WebGL 2');
		const program = gl.createProgram();
		const lines = head.split('\n').length;
		for (const [type, text] of [[gl.VERTEX_SHADER, '#version 300 es\nin vec2 p; void main() { gl_Position = vec4(p, 0, 1); }'], [gl.FRAGMENT_SHADER, head + '#line 1\n' + scene + tail]]) {
			const s = gl.createShader(type);
			gl.shaderSource(s, text);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`the scene does not compile (line numbers are those of the scene file):\n${gl.getShaderInfoLog(s)}`);
			gl.attachShader(program, s);
		}
		gl.linkProgram(program);
		gl.useProgram(program);
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
		const at = (n) => gl.getUniformLocation(program, n);
		gl.uniform2f(at('size'), width, height);
		gl.uniform3f(at('sun'), ...light);
		gl.uniform1f(at('seed'), 1);
		gl.uniform1f(at('t'), t);
		gl.uniform1i(at('clear'), clear ? 1 : 0);
		const full = new OffscreenCanvas(width, height), draw = full.getContext('2d');
		// By tiles: one long draw call would be stopped by the browser.
		for (let y = 0; y < height; y += TILE) for (let x = 0; x < width; x += TILE) {
			gl.uniform2f(at('corner'), x, y);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			gl.finish();
			draw.drawImage(work, x, height - y - TILE);
		}
		const blob = await full.convertToBlob({ type: 'image/webp', quality: 0.88 });
		return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); });
	}, [HEAD + `#define SAMPLES ${samples}\n`, readFileSync(file, 'utf8'), TAIL, width, height, light, t, clear]);
	const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
	writeFileSync(out, bytes);
	console.log(`${out}: ${width} x ${height}, ${Math.round(bytes.length / 1024)} kB`);
} catch (e) {
	console.error(e.message);
	process.exitCode = 1;
} finally {
	await browser.close();
}
