interface QrVersionSpec {
  version: 2 | 3 | 4;
  size: number;
  dataCodewords: number;
  eccCodewords: number;
  maxBytes: number;
  alignmentPos: number;
}

const VERSION_SPECS: readonly QrVersionSpec[] = [
  { version: 2, size: 25, dataCodewords: 34, eccCodewords: 10, maxBytes: 32, alignmentPos: 18 },
  { version: 3, size: 29, dataCodewords: 55, eccCodewords: 15, maxBytes: 53, alignmentPos: 22 },
  { version: 4, size: 33, dataCodewords: 80, eccCodewords: 20, maxBytes: 78, alignmentPos: 26 },
];

const QUIET_ZONE = 4;

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) {
    return 0;
  }
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function computeReedSolomonEcc(data: Uint8Array, eccCount: number): Uint8Array {
  const gen = buildGeneratorPoly(eccCount);
  const work = new Uint8Array(data.length + eccCount);
  work.set(data, 0);

  for (let i = 0; i < data.length; i += 1) {
    const factor = work[i];
    if (factor !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        work[i + j] ^= gfMul(gen[j], factor);
      }
    }
  }

  return work.slice(data.length);
}

function encodeUtf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input);
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function selectVersion(byteLength: number): QrVersionSpec {
  for (let i = 0; i < VERSION_SPECS.length; i += 1) {
    if (byteLength <= VERSION_SPECS[i].maxBytes) {
      return VERSION_SPECS[i];
    }
  }
  return VERSION_SPECS[VERSION_SPECS.length - 1];
}

function buildCodewordBits(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const clampedBytes =
    bytes.length > spec.maxBytes ? bytes.slice(0, spec.maxBytes) : bytes;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  // Byte mode indicator (0100) + 8-bit character count (versions 1..9)
  pushBits(0b0100, 4);
  pushBits(clampedBytes.length, 8);

  for (let i = 0; i < clampedBytes.length; i += 1) {
    pushBits(clampedBytes[i], 8);
  }

  const maxDataBits = spec.dataCodewords * 8;
  const terminatorLen = Math.min(4, maxDataBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) {
    bits.push(0);
  }

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < maxDataBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx += 1;
  }

  const dataBytes = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < spec.dataCodewords; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) {
      val = (val << 1) | bits[i * 8 + b];
    }
    dataBytes[i] = val;
  }

  const eccBytes = computeReedSolomonEcc(dataBytes, spec.eccCodewords);
  const allBits: number[] = [];
  for (let i = 0; i < dataBytes.length; i += 1) {
    for (let b = 7; b >= 0; b -= 1) {
      allBits.push((dataBytes[i] >> b) & 1);
    }
  }
  for (let i = 0; i < eccBytes.length; i += 1) {
    for (let b = 7; b >= 0; b -= 1) {
      allBits.push((eccBytes[i] >> b) & 1);
    }
  }

  // Versions 2..4 require 7 remainder zero bits
  for (let i = 0; i < 7; i += 1) {
    allBits.push(0);
  }

  return allBits;
}

function createBooleanGrid(size: number, fill = false): boolean[][] {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(fill));
}

function drawFinderWithSeparators(
  modules: boolean[][],
  isFunction: boolean[][],
  topRow: number,
  leftCol: number,
  size: number,
): void {
  for (let dr = -1; dr <= 7; dr += 1) {
    const r = topRow + dr;
    if (r < 0 || r >= size) {
      continue;
    }
    for (let dc = -1; dc <= 7; dc += 1) {
      const c = leftCol + dc;
      if (c < 0 || c >= size) {
        continue;
      }
      isFunction[r][c] = true;
      if (dr === -1 || dr === 7 || dc === -1 || dc === 7) {
        modules[r][c] = false;
      } else {
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        modules[r][c] = dist === 3 || dist <= 1;
      }
    }
  }
}

function drawAlignmentPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  centerRow: number,
  centerCol: number,
): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const r = centerRow + dr;
      const c = centerCol + dc;
      isFunction[r][c] = true;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[r][c] = dist === 2 || dist === 0;
    }
  }
}

function reserveFormatArea(isFunction: boolean[][], size: number): void {
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      isFunction[8][i] = true;
      isFunction[i][8] = true;
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    isFunction[8][i] = true;
  }
  for (let i = size - 7; i < size; i += 1) {
    isFunction[i][8] = true;
  }
}

function computeFormatBits(maskId: number): number {
  // ECC Level L = 0b01
  const data = (0b01 << 3) | (maskId & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function applyFormatBits(modules: boolean[][], size: number, maskId: number): void {
  const format = computeFormatBits(maskId);
  const bitAt = (idx: number): boolean => ((format >> idx) & 1) === 1;

  // Strip 1 around top-left finder
  for (let c = 0; c <= 5; c += 1) {
    modules[8][c] = bitAt(14 - c);
  }
  modules[8][7] = bitAt(8);
  modules[8][8] = bitAt(7);
  modules[7][8] = bitAt(6);
  for (let r = 5; r >= 0; r -= 1) {
    modules[r][8] = bitAt(r);
  }

  // Strip 2 around bottom-left and top-right finders
  for (let i = 0; i <= 6; i += 1) {
    modules[size - 1 - i][8] = bitAt(14 - i);
  }
  for (let i = 0; i <= 7; i += 1) {
    modules[8][size - 8 + i] = bitAt(7 - i);
  }
}

function shouldMaskBit(maskId: number, r: number, c: number): boolean {
  switch (maskId) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function countFinderLikeSequences(line: boolean[]): number {
  let count = 0;
  for (let i = 0; i <= line.length - 11; i += 1) {
    // 10111010000
    if (
      line[i] &&
      !line[i + 1] &&
      line[i + 2] &&
      line[i + 3] &&
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6] &&
      !line[i + 7] &&
      !line[i + 8] &&
      !line[i + 9] &&
      !line[i + 10]
    ) {
      count += 1;
    }
    // 00001011101
    if (
      !line[i] &&
      !line[i + 1] &&
      !line[i + 2] &&
      !line[i + 3] &&
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6] &&
      line[i + 7] &&
      line[i + 8] &&
      !line[i + 9] &&
      line[i + 10]
    ) {
      count += 1;
    }
  }
  return count;
}

function computePenaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in rows & columns
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) {
          penalty += 3 + (runLen - 5);
        }
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) {
      penalty += 3 + (runLen - 5);
    }
  }

  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) {
          penalty += 3 + (runLen - 5);
        }
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) {
      penalty += 3 + (runLen - 5);
    }
  }

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color &&
        modules[r + 1][c] === color &&
        modules[r + 1][c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: 1:1:3:1:1 finder-like pattern with 4-light margin
  for (let r = 0; r < size; r += 1) {
    penalty += 40 * countFinderLikeSequences(modules[r]);
  }
  const colLine = new Array<boolean>(size);
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r < size; r += 1) {
      colLine[r] = modules[r][c];
    }
    penalty += 40 * countFinderLikeSequences(colLine);
  }

  // Rule 4: Dark module balance around 50%
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c]) {
        darkCount += 1;
      }
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

export function generateQrMatrix(payload: string): boolean[][] {
  const bytes = encodeUtf8Bytes(payload);
  const spec = selectVersion(bytes.length);
  const size = spec.size;
  const bits = buildCodewordBits(bytes, spec);

  const baseModules = createBooleanGrid(size, false);
  const isFunction = createBooleanGrid(size, false);

  // Finder patterns + separators
  drawFinderWithSeparators(baseModules, isFunction, 0, 0, size);
  drawFinderWithSeparators(baseModules, isFunction, 0, size - 7, size);
  drawFinderWithSeparators(baseModules, isFunction, size - 7, 0, size);

  // Alignment pattern (center not overlapping finders)
  drawAlignmentPattern(
    baseModules,
    isFunction,
    spec.alignmentPos,
    spec.alignmentPos,
  );

  // Timing patterns
  for (let i = 8; i <= size - 9; i += 1) {
    const dark = i % 2 === 0;
    baseModules[6][i] = dark;
    isFunction[6][i] = true;
    baseModules[i][6] = dark;
    isFunction[i][6] = true;
  }

  // Mandatory dark module
  baseModules[size - 8][8] = true;
  isFunction[size - 8][8] = true;

  // Reserve format info cells
  reserveFormatArea(isFunction, size);

  // Place data & ECC bits in zig-zag order
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) {
      rightCol = 5;
    }
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = rightCol - dx;
        if (!isFunction[r][c]) {
          baseModules[r][c] = bitIdx < bits.length ? bits[bitIdx] === 1 : false;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  // Pick optimal mask 0..7
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid = baseModules;

  for (let maskId = 0; maskId < 8; maskId += 1) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) =>
        isFunction[r][c] ? val : val !== shouldMaskBit(maskId, r, c),
      ),
    );
    applyFormatBits(candidate, size, maskId);
    const score = computePenaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = maskId;
      bestGrid = candidate;
    }
  }
  void bestMask;

  // Wrap in 4-module light quiet zone
  const totalSize = size + QUIET_ZONE * 2;
  const output = createBooleanGrid(totalSize, false);
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      output[r + QUIET_ZONE][c + QUIET_ZONE] = bestGrid[r][c];
    }
  }

  return output;
}

export function renderScorecardQr(
  canvas: HTMLCanvasElement,
  payload: string,
): void {
  const matrix = generateQrMatrix(payload);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const width = canvas.width || 164;
  const height = canvas.height || 164;
  const modulesCount = matrix.length;
  const cellSize = Math.max(1, Math.floor(Math.min(width, height) / modulesCount));
  const drawnSize = cellSize * modulesCount;
  const offsetX = Math.floor((width - drawnSize) / 2);
  const offsetY = Math.floor((height - drawnSize) / 2);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#070B14';
  for (let r = 0; r < modulesCount; r += 1) {
    for (let c = 0; c < modulesCount; c += 1) {
      if (matrix[r][c]) {
        ctx.fillRect(
          offsetX + c * cellSize,
          offsetY + r * cellSize,
          cellSize,
          cellSize,
        );
      }
    }
  }
}
