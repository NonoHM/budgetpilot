#!/usr/bin/env node
// Deal two of the six families of style.md. An agent that chooses alone comes back to the same ones.
//   draw.mjs [--not <family>]     --not leaves out a family that cannot hold the content
import { randomInt } from 'node:crypto';

const FAMILIES = ['Board', 'Printed matter', 'Front panel', 'Cut colour', 'Manual', 'Place'];
const [flag, ...rest] = process.argv.slice(2);
const not = rest.join(' ').toLowerCase();
if (flag && (flag !== '--not' || !FAMILIES.some((f) => f.toLowerCase() === not))) {
	console.error(`usage: draw.mjs [--not ${FAMILIES.join(' | ')}]`);
	process.exit(2);
}
const left = FAMILIES.filter((f) => f.toLowerCase() !== not);
const first = left.splice(randomInt(left.length), 1)[0];
console.log(`${first}, or ${left[randomInt(left.length)]}`);
