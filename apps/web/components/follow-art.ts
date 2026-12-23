import type { Draw, Drawing } from "./dot-scene";

type Context = CanvasRenderingContext2D;

const grey = (light: number) => {
  const value = Math.round(Math.min(1, Math.max(0, light)) * 255);
  return `rgb(${value} ${value} ${value})`;
};
const red = (light: number) => `rgb(${Math.round(light * 255)} 0 0)`;
/** A number from 0 to 1 that stays the same for the same seed. */
const noise = (seed: number) => {
  const value = Math.sin(seed * 127.1) * 43758.5453;
  return value - Math.floor(value);
};
const mix = (from: number, to: number, part: number) => from + (to - from) * part;

/** Light falls from the top left, like on the hero lock. */
function shade(ctx: Context, x: number, y: number, w: number, h: number, light: number) {
  const gradient = ctx.createLinearGradient(x, y, x + w, y + h);
  gradient.addColorStop(0, grey(light));
  gradient.addColorStop(1, grey(light * 0.35));
  return gradient;
}

/** Rows of text. Sealed rows are flickering noise, readable rows are solid. */
function text(
  { ctx, time }: Drawing,
  x: number,
  y: number,
  w: number,
  rows: number,
  look: { readable: number; light: number; color?: (light: number) => string },
) {
  const color = look.color ?? grey;
  for (let row = 0; row < rows; row++) {
    const length = Math.round(w * (0.55 + 0.45 * noise(row + 3)));
    for (let dot = 0; dot < w; dot++) {
      const seed = row * 97 + dot;
      const flicker = noise(seed + Math.floor(time * 5 + noise(seed) * 9) * 31);
      const sealed = 0.12 + flicker * flicker * 0.5;
      const readable = dot < length ? 1 : 0;
      const light = mix(sealed, readable, look.readable) * look.light;
      if (light < 0.03) continue;
      ctx.fillStyle = color(light);
      ctx.fillRect(Math.round(x) + dot, Math.round(y) + row * 3, 1, look.readable > 0.5 ? 2 : 1);
    }
  }
}

function box(ctx: Context, x: number, y: number, w: number, h: number, radius: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

/** The value on its way from the project folder to the command. Only `relic run` keeps it sealed on disk. */
export function drawRun(run: number, step: number): Draw {
  const relic = run === 1;
  return (drawing) => {
    const { ctx, width, height, time, glide } = drawing;
    const size = Math.min(height * 0.8, width * 0.24);
    const middle = height / 2;
    const [folder, app] = [width / 4, (width * 3) / 4];
    const [from, to] = [folder + size / 2 + 2, app - size / 2 - 2];

    // The way between the two places.
    ctx.fillStyle = grey(0.22);
    for (let x = from; x < to; x += 3) ctx.fillRect(Math.round(x), Math.round(middle), 1, 1);

    // Project folder
    const readable = glide("readable", relic ? 0 : 1);
    const [left, top] = [folder - size / 2, middle - size * 0.4];
    ctx.fillStyle = shade(ctx, left, top, size, size * 0.8, 0.42);
    box(ctx, left, top, size * 0.46, size * 0.3, 2);
    ctx.fill();
    box(ctx, left, top + size * 0.12, size, size * 0.72, 2);
    ctx.fill();
    ctx.fillStyle = "#000";
    box(ctx, left + 2, top + size * 0.12 + 2, size - 4, size * 0.72 - 4, 1);
    ctx.fill();
    text(
      drawing,
      left + 4,
      top + size * 0.12 + 5,
      size - 8,
      Math.max(2, Math.floor((size * 0.72 - 8) / 3)),
      {
        readable,
        light: relic ? 0.8 : 1,
        color: relic ? grey : red,
      },
    );

    // The command
    const running = glide("running", step === 1 ? 1 : 0);
    const [appLeft, appTop] = [app - size / 2, middle - size * 0.36];
    ctx.fillStyle = shade(ctx, appLeft, appTop, size, size * 0.74, mix(0.3, 0.95, running));
    box(ctx, appLeft, appTop, size, size * 0.74, 2);
    ctx.fill();
    ctx.fillStyle = "#000";
    ctx.fillRect(appLeft + 2, appTop + size * 0.16, size - 4, size * 0.58 - 2);
    ctx.fillStyle = grey(mix(0.4, 1, running));
    ctx.fillRect(appLeft + 4, appTop + size * 0.16 + 3, 2, 2);
    if (running > 0.4) {
      text(
        drawing,
        appLeft + 4,
        appTop + size * 0.16 + 7,
        size - 8,
        Math.max(1, Math.floor((size * 0.58 - 10) / 3)),
        { readable: 1, light: running },
      );
    }

    // While the command runs, the value travels. With Relic it leaves the folder sealed and opens on the way.
    if (step !== 1) return;
    for (let part = 0; part < 30; part++) {
      const at = (part / 30 + time * 0.3) % 1;
      const open = !relic || at > 0.5;
      const wobble = open ? 0 : (noise(part) - 0.5) * size * 0.3 * (1 - at * 2);
      ctx.fillStyle = grey(open ? 1 : 0.25 + noise(part + Math.floor(time * 6)) * 0.45);
      ctx.fillRect(from + (to - from) * at, middle + wobble, open ? 2 : 1, open ? 2 : 1);
    }
  };
}

export type CommitState = "leak" | "blocked" | "fixed" | "done";

/** A file on its way into the Git history, with the leak guard in between. */
export function drawCommit(state: CommitState): Draw {
  const leaked = state === "leak" || state === "blocked";
  return (drawing) => {
    const { ctx, width, height, time, glide } = drawing;
    const middle = height / 2;
    const size = Math.min(height * 0.76, width * 0.2);
    const guard = width * 0.5;
    const history = width * 0.72;
    const gap = Math.min(size * 0.6, (width - history) / 3.6);

    // The history: one dot for each commit.
    const added = glide("added", state === "done" ? 1 : 0, 0.1);
    ctx.fillStyle = grey(0.4);
    ctx.fillRect(history, Math.round(middle), gap * (2 + added), 1);
    for (let commit = 0; commit < 4; commit++) {
      const last = commit === 3;
      const radius = last ? size * 0.17 * added : size * 0.12;
      if (radius < 0.6) continue;
      ctx.fillStyle = grey(last ? 1 : 0.55);
      ctx.beginPath();
      ctx.arc(history + gap * commit, middle + 0.5, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = grey(0.2);
    for (let x = size; x < history; x += 3) ctx.fillRect(Math.round(x), Math.round(middle), 1, 1);

    // The guard
    const alarm = glide("alarm", state === "blocked" ? 1 : 0, 0.3);
    const pass = glide("pass", state === "done" ? 1 : 0, 0.12);
    const shieldHeight = size * 0.98;
    const shield = (scale: number) => {
      const [w, h] = [shieldHeight * 0.4 * scale, (shieldHeight / 2) * scale];
      ctx.beginPath();
      ctx.moveTo(guard, middle - h);
      ctx.quadraticCurveTo(guard + w * 0.6, middle - h * 0.72, guard + w, middle - h * 0.7);
      ctx.quadraticCurveTo(guard + w * 1.08, middle + h * 0.45, guard, middle + h);
      ctx.quadraticCurveTo(guard - w * 1.08, middle + h * 0.45, guard - w, middle - h * 0.7);
      ctx.quadraticCurveTo(guard - w * 0.6, middle - h * 0.72, guard, middle - h);
      ctx.closePath();
    };
    if (alarm > 0.1) {
      for (let ring = 0; ring < 3; ring++) {
        const age = (time * 0.7 + ring / 3) % 1;
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = red(alarm * (1 - age) * 0.8);
        shield(1 + age * 0.7);
        ctx.stroke();
      }
    }
    ctx.fillStyle = shade(
      ctx,
      guard - size * 0.4,
      middle - size * 0.5,
      size * 0.8,
      size,
      mix(0.6, 1, alarm) * mix(1, 0.3, pass),
    );
    shield(1);
    ctx.fill();

    // The file
    const hit = state === "blocked" && time < 0.5 ? Math.sin(time * 40) * (0.5 - time) * 5 : 0;
    const stop = guard - shieldHeight * 0.42 - size * 0.5;
    const start = Math.min(width * 0.17, stop);
    const target = { leak: start, blocked: stop, fixed: start, done: history + gap * 3 }[state];
    const x = glide("file", target, state === "done" ? 0.12 : 0.24) + hit;
    const shown = 1 - added;
    if (shown < 0.08) return;
    const scale = mix(1, 0.3, added);
    const [w, h] = [size * 0.72 * scale, size * 0.92 * scale];
    const [left, top] = [x - w / 2, middle - h / 2];
    ctx.fillStyle = shade(ctx, left, top, w, h, 0.75);
    box(ctx, left, top, w, h, 1.5);
    ctx.fill();
    ctx.fillStyle = "#000";
    box(ctx, left + 1.5, top + 1.5, w - 3, h - 3, 1);
    ctx.fill();
    if (scale < 0.7) return;
    const lines = Math.max(3, Math.floor((h - 6) / 3));
    for (let line = 0; line < lines; line++) {
      const secret = line === Math.floor(lines / 2);
      const length = (w - 7) * (secret ? 1 : 0.45 + 0.5 * noise(line + 11));
      ctx.fillStyle =
        secret && leaked ? red(0.75 + 0.25 * Math.sin(time * 5)) : grey(secret ? 1 : 0.4);
      ctx.fillRect(left + 3.5, Math.round(top + 4 + line * 3), length, secret ? 2 : 1);
    }
  };
}

/** How deep each cut of a project key is. Keys 3 and 4 share no pattern, so one does not fit the other. */
const CUTS: Record<number, readonly number[]> = {
  3: [0.7, 0.25, 0.95, 0.45, 0.6],
  4: [0.3, 0.9, 0.4, 1, 0.15],
};

function drawKey(
  { ctx, glide }: Drawing,
  place: { x: number; y: number; size: number },
  version: number,
  light: number,
  color: (light: number) => string = grey,
) {
  const { x, y, size } = place;
  const bow = size * 0.17;
  const shaft = size * 0.09;
  ctx.fillStyle = color(light);
  ctx.beginPath();
  ctx.arc(x + size - bow, y, bow, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x, y - shaft / 2, size - bow * 1.6, shaft);
  CUTS[version]!.forEach((cut, index) => {
    const depth = glide(`cut-${index}`, cut) * size * 0.13;
    ctx.fillRect(x + size * (0.03 + index * 0.105), y, size * 0.066, shaft / 2 + depth);
  });
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.arc(x + size - bow, y, bow * 0.42, 0, Math.PI * 2);
  ctx.fill();
}

/** A sealed value and someone's copy of the project key. The rows open only for the key that fits. */
export function drawSeal(version: number, tried: number): Draw {
  const fits = version === tried;
  return (drawing) => {
    const { ctx, width, height, time, glide } = drawing;
    const cardHeight = Math.min(height * 0.72, width * 0.2);
    const cardWidth = cardHeight * 1.5;
    const size = cardHeight * 1.3;
    const left = width / 2 - (cardWidth + size * 0.5) / 2;
    const top = (height - cardHeight) / 2;
    const right = left + cardWidth;

    // The key goes in all the way when it fits. A wrong key stays outside and shakes.
    const out = glide("out", fits ? 0 : 1, 0.2);
    const enter = Math.max(0, 1 - time / 0.45) ** 2;
    const shake = !fits && time < 0.9 ? Math.sin(time * 34) * (0.9 - time) * 1.6 : 0;
    const open = glide("open", fits && time > 0.35 ? 1 : 0, 0.14);
    drawKeyAt(
      drawing,
      { x: right - size * mix(0.56, 0.1, out) + enter * size * 0.5 + shake, y: height / 2 },
      size,
      tried,
      fits,
    );

    // The value. It is drawn over the key, so the part that went in is hidden.
    ctx.fillStyle = shade(ctx, left, top, cardWidth, cardHeight, mix(0.42, 0.95, open));
    box(ctx, left, top, cardWidth, cardHeight, 2);
    ctx.fill();
    ctx.fillStyle = "#000";
    box(ctx, left + 2, top + 2, cardWidth - 4, cardHeight - 4, 1);
    ctx.fill();
    text(drawing, left + 4, top + 5, cardWidth - 8, Math.max(2, Math.floor((cardHeight - 8) / 3)), {
      readable: open,
      light: mix(0.8, 1, open),
    });
  };
}

function drawKeyAt(
  { ctx, width, height, time }: Drawing,
  at: { x: number; y: number },
  size: number,
  version: number,
  fits: boolean,
) {
  drawKey(
    { ctx, width, height, time, glide: (_, target) => target },
    { ...at, size },
    version,
    fits ? 1 : 0.85,
    fits ? grey : red,
  );
}
