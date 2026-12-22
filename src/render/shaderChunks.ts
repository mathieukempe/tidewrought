/** Dialect helpers shared by several surfaces. Users must bind noiseTex and the `air` uniform. */
export const CLOUDS = `
float cloudShade(vec2 p) {
  float n = TEX(noiseTex, p * 0.0052 + U.air.xy).r;
  float m = TEX(noiseTex, p * 0.016 + U.air.xy * 1.7).g;
  return 1.0 - 0.42 * U.air.z * smoothstep(0.52, 0.7, n * 0.75 + m * 0.25);
}
`;
