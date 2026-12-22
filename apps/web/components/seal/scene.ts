import { FRAGMENT_SHADER, VERTEX_SHADER } from "./shader";

export interface SealPose {
  /** Turn and pitch, in radians. */
  tilt: readonly [number, number];
  /** How far the two halves are apart. At 0 they sit as in the logo. */
  seam: number;
}

export interface SealScene {
  render(pose: SealPose): void;
  resize(width: number, height: number): void;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const ROWS = 17;
const TEXTURE_SIZE = 1400;

/** Rows of ciphertext, white on transparent. The seed keeps them equal on every visit. */
function drawLettering(font: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TEXTURE_SIZE;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  context.fillStyle = "#fff";
  context.font = `500 44px ${font}`;
  context.textBaseline = "middle";
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647);
  const columns = Math.ceil(TEXTURE_SIZE / context.measureText("M").width);
  for (let row = 0; row < ROWS; row++) {
    const text = Array.from({ length: columns }, () => BASE64[next() % 64]).join("");
    context.fillText(text, 0, ((row + 0.5) * TEXTURE_SIZE) / ROWS);
  }
  return canvas;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/** Returns null when the device can't draw the seal well; the still image stays in its place. */
export function createSealScene(canvas: HTMLCanvasElement, fov: number): SealScene | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    failIfMajorPerformanceCaveat: true,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const program = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const lettering = drawLettering(getComputedStyle(canvas).fontFamily);
  if (!vertex || !fragment || !lettering) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, lettering);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

  const resolution = gl.getUniformLocation(program, "uResolution");
  const tilt = gl.getUniformLocation(program, "uTilt");
  const seam = gl.getUniformLocation(program, "uSeam");
  gl.uniform1f(gl.getUniformLocation(program, "uFov"), fov);

  return {
    render(pose) {
      gl.uniform2f(tilt, pose.tilt[0], pose.tilt[1]);
      gl.uniform1f(seam, pose.seam);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      gl.uniform2f(resolution, width, height);
    },
  };
}
