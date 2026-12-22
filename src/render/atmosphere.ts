import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { RawCubeTexture } from '@babylonjs/core/Materials/Textures/rawCubeTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Constants } from '@babylonjs/core/Engines/constants';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CubeMapToSphericalPolynomialTools } from '@babylonjs/core/Misc/HighDynamicRange/cubemapToSphericalPolynomial';
import { ToHalfFloat } from '@babylonjs/core/Misc/halfFloat';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Scene } from '@babylonjs/core/scene';
import { clamp, lerp, smoothstep } from '../sim/noise';
import { hexLinear } from './shaderDialect';

type RGB = [number, number, number];
const mix3 = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const SIZE = 32;

const DAY = { zenith: hexLinear('#3d7fc0'), horizon: hexLinear('#d3e4e6'), sun: hexLinear('#fff1d9') };
const GOLD = { zenith: hexLinear('#5a7bab'), horizon: hexLinear('#f3bf8e'), sun: hexLinear('#ffb066') };
const NIGHT = { zenith: hexLinear('#1d2c5c'), horizon: hexLinear('#47608c'), sun: hexLinear('#9db8e8') };

/** Sun or moon, sky dome, fog and image-based lighting, all derived from the hour. */
export class Atmosphere {
  readonly sun: DirectionalLight;
  readonly env: RawCubeTexture;
  /** 0 by day, 1 at night: drives window light. */
  night = 0;
  /** Direct light strength relative to noon. */
  strength = 1;
  private dome: Mesh;
  private domeDirs: Float32Array;
  private lastHour = -99;
  private sunDir = new Vector3(0, 1, 0);
  private look = { zenith: DAY.zenith as RGB, horizon: DAY.horizon as RGB, sun: DAY.sun as RGB, glow: 1 };

  constructor(private scene: Scene) {
    this.sun = new DirectionalLight('sun', new Vector3(-1, -1, 0), scene);
    this.env = new RawCubeTexture(scene, this.faces().half, SIZE, Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_HALF_FLOAT, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    this.env.gammaSpace = false;
    scene.environmentTexture = this.env;
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.0015;

    this.dome = CreateSphere('sky', { diameter: 1700, segments: 24, sideOrientation: 1 }, scene);
    this.dome.isPickable = false;
    this.dome.infiniteDistance = true;
    this.dome.applyFog = false;
    const p = this.dome.getVerticesData(VertexBuffer.PositionKind)!;
    this.domeDirs = Float32Array.from(p, (v) => v / 850);
    this.dome.setVerticesData(VertexBuffer.ColorKind, new Float32Array((p.length / 3) * 4).fill(1), true);
    const mat = new PBRMaterial('sky', scene);
    mat.unlit = true;
    mat.fogEnabled = false;
    mat.disableDepthWrite = true;
    this.dome.material = mat;
  }

  /** Linear sky radiance in a direction. */
  private sky(x: number, y: number, z: number, ibl: boolean): RGB {
    const l = this.look;
    if (y < 0 && ibl) {
      // Light bounced off the sea and land.
      const g = mix3(l.horizon, [0.06, 0.16, 0.17], smoothstep(0, 0.25, -y));
      return [g[0] * 0.62, g[1] * 0.62, g[2] * 0.62];
    }
    const c = mix3(l.horizon, l.zenith, Math.pow(clamp(y, 0, 1), 0.52));
    const d = Math.max(0, x * this.sunDir.x + y * this.sunDir.y + z * this.sunDir.z);
    const halo = (Math.pow(d, 6) * 0.22 + Math.pow(d, 60) * 0.7) * l.glow;
    return [c[0] + l.sun[0] * halo, c[1] + l.sun[1] * halo, c[2] + l.sun[2] * halo];
  }

  private faces(): { half: Uint16Array[]; float: Float32Array[] } {
    const half: Uint16Array[] = [], float: Float32Array[] = [];
    // +X, -X, +Y, -Y, +Z, -Z
    const dir = (f: number, u: number, v: number): RGB =>
      ([[1, -v, -u], [-1, -v, u], [u, 1, v], [u, -1, -v], [u, -v, 1], [-u, -v, -1]] as RGB[])[f];
    for (let f = 0; f < 6; f++) {
      const fl = new Float32Array(SIZE * SIZE * 4), hf = new Uint16Array(SIZE * SIZE * 4);
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const [a, b, c] = dir(f, ((x + 0.5) / SIZE) * 2 - 1, ((y + 0.5) / SIZE) * 2 - 1);
        const n = Math.hypot(a, b, c), rgb = this.sky(a / n, b / n, c / n, true), i = (y * SIZE + x) * 4;
        for (let k = 0; k < 3; k++) { fl[i + k] = rgb[k]; hf[i + k] = ToHalfFloat(rgb[k]); }
        fl[i + 3] = 1;
        hf[i + 3] = ToHalfFloat(1);
      }
      half.push(hf);
      float.push(fl);
    }
    return { half, float };
  }

  /** Returns true when lighting changed enough that shadows must be redrawn. */
  update(hour: number): boolean {
    if (Math.abs(hour - this.lastHour) < 0.02) return false;
    this.lastHour = hour;
    const arc = ((hour - 5.5) / 13.5) * Math.PI;
    const elev = Math.sin(arc);
    const up = elev > 0;
    // The moon runs the opposite arc, so light always comes from somewhere above.
    const a = up ? arc : arc - Math.PI * Math.sign(arc);
    const tilt = lerp(0.2, up ? 0.9 : 0.75, Math.abs(elev));
    this.sunDir.set(Math.cos(a) * Math.cos(tilt), Math.sin(tilt), -0.55 * Math.cos(tilt)).normalize();
    this.sun.direction = this.sunDir.scale(-1);
    this.sun.position = this.sunDir.scale(110);

    const day = smoothstep(0.12, 0.55, elev), dusk = smoothstep(-0.22, 0.1, elev);
    const pick = (k: 'zenith' | 'horizon' | 'sun') => mix3(mix3(NIGHT[k], GOLD[k], dusk), DAY[k], day);
    this.look = { zenith: pick('zenith'), horizon: pick('horizon'), sun: up ? mix3(GOLD.sun, DAY.sun, day) : NIGHT.sun, glow: up ? 1 : 0.25 };
    this.night = 1 - smoothstep(-0.12, 0.2, elev);
    // Fade through the changeover so the shadow direction can flip unseen.
    const fade = smoothstep(0, 0.1, Math.abs(elev));
    this.strength = (up ? lerp(0.55, 1, day) : 0.3) * fade;
    this.sun.diffuse = new Color3(...this.look.sun);
    this.sun.specular = this.sun.diffuse;
    this.sun.intensity = 5 * this.strength;
    this.scene.environmentIntensity = lerp(0.95, 0.88, day);

    const h = this.look.horizon;
    // Babylon converts fog from gamma space for PBR materials.
    this.scene.fogColor = new Color3(h[0], h[1], h[2]).toGammaSpace();
    this.scene.clearColor = new Color4(h[0], h[1], h[2], 1);

    const colours = new Float32Array((this.domeDirs.length / 3) * 4);
    for (let i = 0, j = 0; i < this.domeDirs.length; i += 3, j += 4) {
      const c = this.sky(this.domeDirs[i], Math.max(0, this.domeDirs[i + 1]), this.domeDirs[i + 2], false);
      colours[j] = c[0]; colours[j + 1] = c[1]; colours[j + 2] = c[2]; colours[j + 3] = 1;
    }
    this.dome.updateVerticesData(VertexBuffer.ColorKind, colours);

    const { half, float } = this.faces();
    this.env.update(half, Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_HALF_FLOAT, false);
    this.env.sphericalPolynomial = CubeMapToSphericalPolynomialTools.ConvertCubeMapToSphericalPolynomial({
      size: SIZE, right: float[0], left: float[1], up: float[2], down: float[3], front: float[4], back: float[5],
      format: Constants.TEXTUREFORMAT_RGBA, type: Constants.TEXTURETYPE_FLOAT, gammaSpace: false,
    });
    return true;
  }
}
