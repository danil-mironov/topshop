// QR codes for the phone link: byte mode, error correction level M, versions 1–10 (up to
// 213 bytes), plenty for a link with a key. Follows the QR code standard (ISO/IEC 18004)
// step by step: data → codewords with Reed–Solomon error correction → modules → mask.
// Used by the page (settings on the computer) and by npm run lan (in the terminal).

const EC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; // level M, versions 1–10
const EC_BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

// Everything a version holds once the fixed patterns are drawn, in 8-bit codewords.
function totalCodewords(ver) {
  let modules = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2; // alignment patterns across
    modules -= (25 * n - 10) * n - 55;
    if (ver >= 7) modules -= 36; // version information
  }
  return Math.floor(modules / 8);
}

const dataCodewords = (ver) => totalCodewords(ver) - EC_PER_BLOCK[ver - 1] * EC_BLOCKS[ver - 1];

function pickVersion(bytes) {
  for (let ver = 1; ver <= 10; ver++) {
    if (4 + (ver <= 9 ? 8 : 16) + bytes * 8 <= dataCodewords(ver) * 8) return ver;
  }
  throw new Error('Слишком длинный текст для QR-кода');
}

// Mode, length, the bytes, a terminator, then the standard padding bytes.
function encodeData(bytes, ver) {
  const bits = [];
  const put = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4); // byte mode
  put(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const capacity = dataCodewords(ver) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  return codewords;
}

// Multiplication in GF(256) with the QR code polynomial x^8 + x^4 + x^3 + x^2 + 1.
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

// The generator polynomial (x - 1)(x - 2)(x - 4)…, without its leading 1.
function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 2);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => (result[i] ^= gfMul(coef, factor)));
  }
  return result;
}

// Splits the data into blocks, adds error correction to each, and interleaves them.
export function withErrorCorrection(data, ver) {
  const blocks = EC_BLOCKS[ver - 1];
  const ecLen = EC_PER_BLOCK[ver - 1];
  const total = totalCodewords(ver);
  const shortBlocks = blocks - (total % blocks);
  const shortLen = Math.floor(total / blocks) - ecLen; // data codewords in a short block
  const divisor = rsDivisor(ecLen);
  const split = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const own = data.slice(at, at + shortLen + (i < shortBlocks ? 0 : 1));
    at += own.length;
    split.push({ data: own, ec: rsRemainder(own, divisor) });
  }
  const result = [];
  for (let i = 0; i <= shortLen; i++) for (const b of split) if (i < b.data.length) result.push(b.data[i]);
  for (let i = 0; i < ecLen; i++) for (const b of split) result.push(b.ec[i]);
  return result;
}

function alignmentPositions(ver, size) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const step = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < n; pos -= step) result.splice(1, 0, pos);
  return result;
}

// 2 bits of error correction level (M is 00) and 3 of mask, 10 bits of BCH code, masked.
function formatBits(mask) {
  let rem = mask;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((mask << 10) | rem) ^ 0x5412;
}

function drawFormat(set, size, mask) {
  const bits = formatBits(mask);
  const on = (i) => ((bits >>> i) & 1) === 1;
  // beside the top left finder pattern
  for (let i = 0; i <= 5; i++) set(8, i, on(i));
  set(8, 7, on(6));
  set(8, 8, on(7));
  set(7, 8, on(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, on(i));
  // the copy, split between the other two
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, on(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, on(i));
  set(8, size - 8, true); // always dark
}

// Versions 7 and up: 6 bits of version and 12 of BCH code, in two 6×3 blocks.
function drawVersion(set, size, ver) {
  let rem = ver;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (ver << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const on = ((bits >>> i) & 1) === 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    set(a, b, on);
    set(b, a, on);
  }
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask(dark, fixed, mask) {
  const flip = MASKS[mask];
  for (let y = 0; y < dark.length; y++) {
    for (let x = 0; x < dark.length; x++) if (!fixed[y][x] && flip(x, y)) dark[y][x] = !dark[y][x];
  }
}

// How hard a mask makes the code to read, by the four rules of the standard: runs of one
// colour, 2×2 blocks, look-alikes of the finder pattern, and too much dark or light.
function penalty(dark) {
  const size = dark.length;
  let score = 0;
  for (let i = 0; i < size; i++) {
    for (const line of [dark[i], dark.map((row) => row[i])]) {
      let run = 1;
      for (let j = 1; j <= size; j++) {
        if (j < size && line[j] === line[j - 1]) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      const text = line.map((on) => (on ? '1' : '0')).join('');
      for (const pattern of ['10111010000', '00001011101']) {
        for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40;
      }
    }
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = dark[y][x];
      if (c === dark[y][x + 1] && c === dark[y + 1][x] && c === dark[y + 1][x + 1]) score += 3;
    }
  }
  const darkCount = dark.reduce((n, row) => n + row.filter(Boolean).length, 0);
  return score + 10 * (Math.ceil(Math.abs(darkCount * 20 - size * size * 10) / (size * size)) - 1);
}

// The code as rows of modules, true for dark. `mask` picks one by hand (for tests).
export function qrMatrix(text, mask = null) {
  const bytes = new TextEncoder().encode(text);
  const ver = pickVersion(bytes.length);
  const size = ver * 4 + 17;
  const dark = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, on) => {
    dark[y][x] = on;
    fixed[y][x] = true;
  };

  // timing patterns, then the finder patterns with their light borders over them
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  const align = alignmentPositions(ver, size);
  const last = align.length - 1;
  align.forEach((cx, i) =>
    align.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; // finder corners
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }),
  );
  drawFormat(set, size, 0); // reserves its place; drawn again with the chosen mask
  if (ver >= 7) drawVersion(set, size, ver);

  // the codewords, zigzagging up and down two columns at a time from the bottom right
  const codewords = withErrorCorrection(encodeData(bytes, ver), ver);
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // the vertical timing pattern
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = upward ? size - 1 - vert : vert;
        if (fixed[y][x] || bit >= codewords.length * 8) continue;
        dark[y][x] = ((codewords[bit >>> 3] >>> (7 - (bit & 7))) & 1) === 1;
        bit++;
      }
    }
  }

  let best = mask;
  if (best === null) {
    let lowest = Infinity;
    for (let m = 0; m < MASKS.length; m++) {
      applyMask(dark, fixed, m);
      drawFormat(set, size, m);
      const score = penalty(dark);
      if (score < lowest) [lowest, best] = [score, m];
      applyMask(dark, fixed, m); // undo
    }
  }
  applyMask(dark, fixed, best);
  drawFormat(set, size, best);
  return dark;
}

// An SVG picture with the 4-module light margin the standard asks for.
export function qrSvg(text) {
  const rows = qrMatrix(text);
  const n = rows.length + 8;
  let path = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let run = 1;
      while (row[x + run]) run++;
      path += `M${x + 4} ${y + 4}h${run}v1h-${run}z`;
      x += run - 1;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR-код ссылки"><rect width="${n}" height="${n}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

// For a terminal: two rows of modules per line of text, black on white whatever the theme.
export function qrText(text) {
  const rows = qrMatrix(text);
  const n = rows.length;
  const dark = (x, y) => x >= 0 && y >= 0 && x < n && y < n && rows[y][x];
  const lines = [];
  for (let y = -4; y < n + 4; y += 2) {
    let line = '';
    for (let x = -4; x < n + 4; x++) {
      const top = dark(x, y);
      const bottom = dark(x, y + 1);
      line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
    }
    lines.push(`\x1b[30;107m${line}\x1b[0m`);
  }
  return lines.join('\n');
}
