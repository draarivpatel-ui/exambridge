import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const assetsDir = path.join(projectRoot, "assets");

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (let index = 0; index < buffer.length; index += 1) {
    crc = crcTable[(crc ^ buffer[index]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function adler32(buffer) {
  let a = 1;
  let b = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    a = (a + buffer[index]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function createBitWriter() {
  const bytes = [];
  let current = 0;
  let bitCount = 0;
  function writeBit(bit) {
    if (bit) {
      current |= 1 << bitCount;
    }
    bitCount += 1;
    if (bitCount === 8) {
      bytes.push(current);
      current = 0;
      bitCount = 0;
    }
  }
  return {
    writeLSB(value, bits) {
      for (let index = 0; index < bits; index += 1) {
        writeBit((value >>> index) & 1);
      }
    },
    writeMSB(value, bits) {
      for (let index = bits - 1; index >= 0; index -= 1) {
        writeBit((value >>> index) & 1);
      }
    },
    finish() {
      if (bitCount > 0) {
        bytes.push(current);
        current = 0;
        bitCount = 0;
      }
      return Buffer.from(bytes);
    }
  };
}

function fixedLiteralCode(symbol) {
  if (symbol <= 143) {
    return { code: 0x30 + symbol, bits: 8 };
  }
  if (symbol <= 255) {
    return { code: 0x190 + symbol - 144, bits: 9 };
  }
  if (symbol <= 279) {
    return { code: symbol - 256, bits: 7 };
  }
  return { code: 0xC0 + symbol - 280, bits: 8 };
}

function writeFixedSymbol(writer, symbol) {
  const encoded = fixedLiteralCode(symbol);
  writer.writeMSB(encoded.code, encoded.bits);
}

const lengthTable = [
  { code: 257, base: 3, extraBits: 0 },
  { code: 258, base: 4, extraBits: 0 },
  { code: 259, base: 5, extraBits: 0 },
  { code: 260, base: 6, extraBits: 0 },
  { code: 261, base: 7, extraBits: 0 },
  { code: 262, base: 8, extraBits: 0 },
  { code: 263, base: 9, extraBits: 0 },
  { code: 264, base: 10, extraBits: 0 },
  { code: 265, base: 11, extraBits: 1 },
  { code: 266, base: 13, extraBits: 1 },
  { code: 267, base: 15, extraBits: 1 },
  { code: 268, base: 17, extraBits: 1 },
  { code: 269, base: 19, extraBits: 2 },
  { code: 270, base: 23, extraBits: 2 },
  { code: 271, base: 27, extraBits: 2 },
  { code: 272, base: 31, extraBits: 2 },
  { code: 273, base: 35, extraBits: 3 },
  { code: 274, base: 43, extraBits: 3 },
  { code: 275, base: 51, extraBits: 3 },
  { code: 276, base: 59, extraBits: 3 },
  { code: 277, base: 67, extraBits: 4 },
  { code: 278, base: 83, extraBits: 4 },
  { code: 279, base: 99, extraBits: 4 },
  { code: 280, base: 115, extraBits: 4 },
  { code: 281, base: 131, extraBits: 5 },
  { code: 282, base: 163, extraBits: 5 },
  { code: 283, base: 195, extraBits: 5 },
  { code: 284, base: 227, extraBits: 5 }
];

const distanceTable = [
  { code: 0, base: 1, extraBits: 0 },
  { code: 1, base: 2, extraBits: 0 },
  { code: 2, base: 3, extraBits: 0 },
  { code: 3, base: 4, extraBits: 0 },
  { code: 4, base: 5, extraBits: 1 },
  { code: 5, base: 7, extraBits: 1 },
  { code: 6, base: 9, extraBits: 2 },
  { code: 7, base: 13, extraBits: 2 },
  { code: 8, base: 17, extraBits: 3 },
  { code: 9, base: 25, extraBits: 3 },
  { code: 10, base: 33, extraBits: 4 },
  { code: 11, base: 49, extraBits: 4 },
  { code: 12, base: 65, extraBits: 5 },
  { code: 13, base: 97, extraBits: 5 },
  { code: 14, base: 129, extraBits: 6 },
  { code: 15, base: 193, extraBits: 6 },
  { code: 16, base: 257, extraBits: 7 },
  { code: 17, base: 385, extraBits: 7 },
  { code: 18, base: 513, extraBits: 8 },
  { code: 19, base: 769, extraBits: 8 },
  { code: 20, base: 1025, extraBits: 9 },
  { code: 21, base: 1537, extraBits: 9 },
  { code: 22, base: 2049, extraBits: 10 },
  { code: 23, base: 3073, extraBits: 10 },
  { code: 24, base: 4097, extraBits: 11 },
  { code: 25, base: 6145, extraBits: 11 },
  { code: 26, base: 8193, extraBits: 12 },
  { code: 27, base: 12289, extraBits: 12 },
  { code: 28, base: 16385, extraBits: 13 },
  { code: 29, base: 24577, extraBits: 13 }
];

function lengthEncoding(length) {
  if (length === 258) {
    return { code: 285, extraValue: 0, extraBits: 0 };
  }
  for (let index = lengthTable.length - 1; index >= 0; index -= 1) {
    const entry = lengthTable[index];
    if (length >= entry.base) {
      return { code: entry.code, extraValue: length - entry.base, extraBits: entry.extraBits };
    }
  }
  throw new RangeError("invalid deflate match length");
}

function distanceEncoding(distance) {
  for (let index = distanceTable.length - 1; index >= 0; index -= 1) {
    const entry = distanceTable[index];
    if (distance >= entry.base) {
      return { code: entry.code, extraValue: distance - entry.base, extraBits: entry.extraBits };
    }
  }
  throw new RangeError("invalid deflate match distance");
}

function deflateFixedCompress(buffer) {
  const writer = createBitWriter();
  writer.writeLSB(1, 1);
  writer.writeLSB(1, 2);
  const heads = new Map();

  function hashAt(position) {
    return buffer[position] | (buffer[position + 1] << 8) | (buffer[position + 2] << 16);
  }

  function addPosition(position) {
    if (position + 2 >= buffer.length) {
      return;
    }
    const key = hashAt(position);
    let list = heads.get(key);
    if (!list) {
      list = [];
      heads.set(key, list);
    }
    list.push(position);
    if (list.length > 48) {
      list.splice(0, list.length - 48);
    }
  }

  let position = 0;
  while (position < buffer.length) {
    let bestLength = 0;
    let bestDistance = 0;
    if (position + 2 < buffer.length) {
      const list = heads.get(hashAt(position));
      if (list) {
        for (let candidateIndex = list.length - 1; candidateIndex >= 0; candidateIndex -= 1) {
          const candidate = list[candidateIndex];
          const distance = position - candidate;
          if (distance > 32768) {
            break;
          }
          const maximum = Math.min(258, buffer.length - position);
          let length = 0;
          while (length < maximum && buffer[candidate + length] === buffer[position + length]) {
            length += 1;
          }
          if (length > bestLength) {
            bestLength = length;
            bestDistance = distance;
            if (length >= maximum) {
              break;
            }
          }
        }
      }
    }

    if (bestLength >= 3) {
      const lengthInfo = lengthEncoding(bestLength);
      writeFixedSymbol(writer, lengthInfo.code);
      if (lengthInfo.extraBits) {
        writer.writeLSB(lengthInfo.extraValue, lengthInfo.extraBits);
      }
      const distanceInfo = distanceEncoding(bestDistance);
      writer.writeMSB(distanceInfo.code, 5);
      if (distanceInfo.extraBits) {
        writer.writeLSB(distanceInfo.extraValue, distanceInfo.extraBits);
      }
      const end = position + bestLength;
      while (position < end) {
        addPosition(position);
        position += 1;
      }
    } else {
      writeFixedSymbol(writer, buffer[position]);
      addPosition(position);
      position += 1;
    }
  }
  writeFixedSymbol(writer, 256);
  return writer.finish();
}

function zlibEncodePureJs(buffer) {
  const compressed = deflateFixedCompress(buffer);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(adler32(buffer), 0);
  return Buffer.concat([Buffer.from([0x78, 0x01]), compressed, checksum]);
}

function uint32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value >>> 0, 0);
  return buffer;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBuffer, data]);
  return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
}

function insideRoundedRect(x, y, left, top, right, bottom, radius) {
  if (x < left || x > right || y < top || y > bottom) {
    return false;
  }
  const cx = x < left + radius ? left + radius : (x > right - radius ? right - radius : x);
  const cy = y < top + radius ? top + radius : (y > bottom - radius ? bottom - radius : y);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

const glyphs = {
  E: [
    "11111",
    "10000",
    "10000",
    "11110",
    "10000",
    "10000",
    "11111"
  ],
  B: [
    "11110",
    "10001",
    "10001",
    "11110",
    "10001",
    "10001",
    "11110"
  ]
};

function pixelColor(x, y, size) {
  const paper = [250, 247, 242];
  const forest = [30, 58, 47];
  const forestLight = [42, 82, 64];
  const cream = [255, 253, 248];
  const terracotta = [200, 90, 50];
  const gold = [184, 135, 43];
  const margin = size * 0.065;
  const radius = size * 0.19;
  if (!insideRoundedRect(x, y, margin, margin, size - margin, size - margin, radius)) {
    return paper;
  }

  const edge = size * 0.018;
  const nearEdge = x < margin + edge || x > size - margin - edge || y < margin + edge || y > size - margin - edge;
  let color = nearEdge ? forestLight : forest;

  const ribbonWidth = size * 0.09;
  const ribbonLeft = size * 0.69;
  const ribbonTop = margin;
  const ribbonBottom = size * 0.34;
  if (x >= ribbonLeft && x <= ribbonLeft + ribbonWidth && y >= ribbonTop && y <= ribbonBottom) {
    color = terracotta;
    const notchY = size * 0.31;
    if (y > notchY && Math.abs(x - (ribbonLeft + ribbonWidth / 2)) < (y - notchY) * 0.75) {
      color = forest;
    }
  }

  const scale = Math.max(2, Math.round(size / 24));
  const letterHeight = 7 * scale;
  const letterWidth = 5 * scale;
  const gap = scale;
  const totalWidth = letterWidth * 2 + gap;
  const startX = Math.round((size - totalWidth) / 2);
  const startY = Math.round(size * 0.39);
  const letters = ["E", "B"];
  for (let letterIndex = 0; letterIndex < letters.length; letterIndex += 1) {
    const glyph = glyphs[letters[letterIndex]];
    const originX = startX + letterIndex * (letterWidth + gap);
    const localX = Math.floor((x - originX) / scale);
    const localY = Math.floor((y - startY) / scale);
    if (localY >= 0 && localY < glyph.length && localX >= 0 && localX < glyph[localY].length && glyph[localY][localX] === "1") {
      color = cream;
    }
  }

  const underlineY = Math.round(startY + letterHeight + scale * 1.3);
  if (y >= underlineY && y < underlineY + Math.max(2, scale * 0.55) && x >= startX && x < startX + totalWidth) {
    color = gold;
  }

  const pageLineY = Math.round(size * 0.76);
  if (y >= pageLineY && y <= pageLineY + Math.max(1, size * 0.008) && x >= size * 0.25 && x <= size * 0.75) {
    color = cream;
  }
  return color;
}

function encodePng(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  let offset = 0;
  for (let y = 0; y < size; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < size; x += 1) {
      const color = pixelColor(x + 0.5, y + 0.5, size);
      raw[offset] = color[0];
      raw[offset + 1] = color[1];
      raw[offset + 2] = color[2];
      offset += 3;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk("IHDR", header),
    chunk("IDAT", zlibEncodePureJs(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

mkdirSync(assetsDir, { recursive: true });
for (const size of [192, 512]) {
  const png = encodePng(size);
  const target = path.join(assetsDir, "icon-" + size + ".png");
  writeFileSync(target, png);
  const signature = png.subarray(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a" || png.length < 100) {
    throw new Error("Generated PNG failed signature or size validation for " + target);
  }
  console.log(target + " " + png.length + " bytes");
}
