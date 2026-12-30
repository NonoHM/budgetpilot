// A sheet of paper seen from above, in the shadow of a branch: the ground for a chart, a trace, a map or a title.
// render.mjs sheet.glsl sheet.webp --light -11,16,-8     The far light makes the shadow of the branch sharp.
const vec3 EYE = vec3(0., 7., .9), LOOK = vec3(0., 0., -.1), LIGHT = vec3(1., .93, .80), SKY = vec3(.62, .74, .78), SHADE = vec3(.16, .24, .24);
const float LENS = 3.6, SOFT = .035, HAZE = 0., GRAIN = .03;
float leaf(vec3 p, float a) { p.xz *= turn(a); return max(length(vec2(abs(p.x) + .32, p.z)) - .46, abs(p.y) - .01) * .8; }
vec2 map(vec3 p) {
	vec2 d = vec2(p.y - .015 * fbm(p * vec3(1.2, 1, 9)), 1.);                                    // the table
	float curl = .02 + .1 * pow(abs(p.x) / 1.9, 6.);                                             // the ends of the sheet lift
	d = nearest(d, vec2(box(p - vec3(0, curl, .3), vec3(1.9, .006, .95), .006) * .7, 2.));
	float twig = rod(p, vec3(-4.6, 4, -3.6), vec3(-1.9, 3.7, -2.3), .02);                        // out of the frame: only its shadow is seen
	for (float i = 0.; i < 7.; i++) twig = min(twig, leaf(p - mix(vec3(-4.4, 4, -3.5), vec3(-1.9, 3.7, -2.3), i / 6.) - vec3(0, 0, mod(i, 2.) * .6 - .3), i * 1.3));
	return nearest(d, vec2(twig, 1.));
}
Material material(float id, vec3 p) {
	if (id < 1.5) return Material(mix(vec3(.30, .47, .45), vec3(.38, .56, .53), fbm(p * vec3(1.5, 1, 14))), .55, 0., 0.);
	return Material(vec3(.95, .92, .85) - .05 * fbm(p * 40.), .9, 0., 0.);
}
vec3 background(vec3 d, vec2 uv) { return vec3(.3, .45, .44); }
