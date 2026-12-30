// An object on a table, seen from the front, with room for the title on its left.
const vec3 EYE = vec3(0., 1.5, 6.), LOOK = vec3(-.9, .75, 0.), LIGHT = vec3(1., .96, .88), SKY = vec3(.55, .66, .68), SHADE = vec3(.12, .20, .22);
const float LENS = 2.4, SOFT = .12, HAZE = .015, GRAIN = .035;
vec2 map(vec3 p) {
	vec2 d = vec2(p.y, 1.);                                                        // the table
	vec3 q = p - vec3(.3, .62, 0.);
	float cup = max(drum(q, .62, .6, .12), -drum(q - vec3(0, .3, 0), .54, .6, .1)); // a cup is a drum minus a drum
	d = nearest(d, vec2(melt(cup, max(ring((q - vec3(.68, .02, 0)).xzy, .3, .075), .5 - length(q.xz)), .12), 2.));
	d = nearest(d, vec2(drum(q - vec3(0, .36, 0), .55, .02, .01), 3.));            // coffee
	return nearest(d, vec2(rod(p, vec3(-1.7, .06, 1.), vec3(-.5, .06, 1.6), .05), 4.));
}
Material material(float id, vec3 p) { // colour, rough 0 to 1, metal 0 or 1, glow
	if (id < 1.5) return Material(mix(vec3(.42, .28, .20), vec3(.60, .43, .31), fbm(p * vec3(2, 1, 22))), .5, 0., 0.);
	if (id < 2.5) return Material(mix(vec3(.12, .42, .40), vec3(.20, .52, .48), fbm(p * 6.)), .18, 0., 0.);
	if (id < 3.5) return Material(vec3(.20, .11, .07), .05, 0., 0.);
	return Material(vec3(.90, .88, .85), .22, 1., 0.);
}
vec3 background(vec3 d, vec2 uv) { return mix(vec3(.13, .22, .23), vec3(.50, .56, .53), smoothstep(1.8, -.2, length(uv - vec2(-.9, .7)))); }
