#!/usr/bin/env node
// Samples a damped spring into a CSS linear() easing.
// Usage: node docs/design/tools/spring.mjs [dampingRatio=0.86] [samples=24]
// The output is pasted into --ease-spring in src/styles/tokens.css.
// Physics: x(t) = 1 − e^(−ζωt) · (cos(ω_d t) + (ζω/ω_d) · sin(ω_d t)), ω_d = ω·√(1−ζ²).

const zeta = Number(process.argv[2] ?? 0.86);
const samples = Number(process.argv[3] ?? 24);
const omega = 1; // natural frequency; time is normalised below
const omegaD = omega * Math.sqrt(1 - zeta * zeta);

const x = (t) =>
  1 - Math.exp(-zeta * omega * t) * (Math.cos(omegaD * t) + ((zeta * omega) / omegaD) * Math.sin(omegaD * t));

// Find the time after which the curve stays within 0.1 % of the target.
let settle = 0;
for (let t = 0; t < 60; t += 0.01) if (Math.abs(x(t) - 1) > 0.001) settle = t;
const end = settle * 1.02;

const pts = [];
for (let i = 0; i <= samples; i++) {
  const p = i / samples;
  pts.push(i === samples ? '1' : x(p * end).toFixed(4).replace(/\.?0+$/, '') || '0');
}
const overshoot = Math.max(...Array.from({ length: 2000 }, (_, i) => x((i / 2000) * end))) - 1;
console.log(`/* ζ = ${zeta}, peak overshoot ${(overshoot * 100).toFixed(2)} % */`);
console.log(`linear(${pts.join(', ')})`);
