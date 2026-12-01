import { crc32, inflateSync } from "node:zlib";

// 只读 PNG 的 tEXt、zTXt、iTXt。IDAT 是压缩后的像素，不解码成文字。
// 不调用 OCR。关键字按规范用 Latin-1；iTXt 的译文和正文用 UTF-8。

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_TEXT_BYTES = 1024 * 1024;

// 这些块不承载文案。除此之外的块（例如 eXIf）可能夹着说明文字，调用方应单独处理。
const NON_TEXT_CHUNKS = new Set([
  "IHDR", "PLTE", "IDAT", "IEND",
  "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCv", "cLLi",
  "bKGD", "hIST", "tRNS", "pHYs", "sPLT", "tIME",
  "oFFs", "pCAL", "sCAL", "gIFg", "gIFx", "gIFt",
  "acTL", "fcTL", "fdAT",
]);

function readCString(data, start, label) {
  const end = data.indexOf(0, start);
  if (end < 0) throw new Error(`${label} 缺少分隔符`);
  return { bytes: data.subarray(start, end), next: end + 1 };
}

function readKeyword(bytes, label) {
  const keyword = bytes.toString("latin1");
  if (keyword.length < 1 || keyword.length > 79) throw new Error(`${label} 的关键字长度不对`);
  for (let i = 0; i < keyword.length; i += 1) {
    if (keyword.charCodeAt(i) < 0x20) throw new Error(`${label} 的关键字含控制字符`);
  }
  return keyword;
}

function decodeUtf8(bytes, label) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${label} 不是 UTF-8`);
  }
}

function inflateText(bytes) {
  try {
    return inflateSync(bytes, { maxOutputLength: MAX_TEXT_BYTES });
  } catch (error) {
    throw new Error(`PNG 文本块解压失败: ${error.message}`);
  }
}

function readTextChunk(type, data) {
  if (type === "tEXt") {
    const keyword = readCString(data, 0, "tEXt");
    return {
      type,
      keyword: readKeyword(keyword.bytes, "tEXt"),
      lang: "",
      translated: "",
      text: data.subarray(keyword.next).toString("latin1"),
    };
  }
  if (type === "zTXt") {
    const keyword = readCString(data, 0, "zTXt");
    if (keyword.next >= data.length) throw new Error("zTXt 缺少压缩方法");
    if (data[keyword.next] !== 0) throw new Error("zTXt 的压缩方法不是 0");
    return {
      type,
      keyword: readKeyword(keyword.bytes, "zTXt"),
      lang: "",
      translated: "",
      text: inflateText(data.subarray(keyword.next + 1)).toString("latin1"),
    };
  }
  const keyword = readCString(data, 0, "iTXt");
  if (keyword.next + 1 >= data.length) throw new Error("iTXt 缺少压缩标志");
  const flag = data[keyword.next];
  const method = data[keyword.next + 1];
  if (flag !== 0 && flag !== 1) throw new Error("iTXt 的压缩标志不是 0 或 1");
  if (method !== 0) throw new Error("iTXt 的压缩方法不是 0");
  const lang = readCString(data, keyword.next + 2, "iTXt");
  const translated = readCString(data, lang.next, "iTXt");
  const payload = data.subarray(translated.next);
  const textBytes = flag === 1 ? inflateText(payload) : payload;
  return {
    type,
    keyword: readKeyword(keyword.bytes, "iTXt"),
    lang: lang.bytes.toString("latin1"),
    translated: decodeUtf8(translated.bytes, "iTXt 翻译关键字"),
    text: decodeUtf8(textBytes, "iTXt 文本"),
  };
}

export function extractPngText(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error("不是 PNG");
  }
  const chunkTypes = [];
  const texts = [];
  const unrecognizedChunks = [];
  let offset = PNG_SIGNATURE.length;
  let sawEnd = false;
  while (offset < bytes.length) {
    if (bytes.length - offset < 12) throw new Error("PNG 末尾有残留字节");
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) throw new Error("PNG 块类型无效");
    const dataEnd = offset + 8 + length;
    if (dataEnd + 4 > bytes.length) throw new Error(`PNG 块 ${type} 被截断`);
    const actual = crc32(bytes.subarray(offset + 4, dataEnd)) >>> 0;
    if (actual !== bytes.readUInt32BE(dataEnd)) throw new Error(`PNG 块 ${type} 的 CRC 不对`);
    const data = bytes.subarray(offset + 8, dataEnd);
    chunkTypes.push(type);
    if (type === "tEXt" || type === "zTXt" || type === "iTXt") texts.push(readTextChunk(type, data));
    else if (!NON_TEXT_CHUNKS.has(type)) unrecognizedChunks.push(type);
    if (type === "IEND") sawEnd = true;
    offset = dataEnd + 4;
  }
  if (!sawEnd) throw new Error("PNG 缺少 IEND");
  return { chunkTypes, texts, unrecognizedChunks };
}

// 送进红线的是关键字、翻译关键字和正文。语言标签不是文案。
export function embeddedPlainText(parsed) {
  return parsed.texts
    .map((item) => [item.keyword, item.translated, item.text].filter((part) => part !== "").join("\n"))
    .filter((part) => part !== "")
    .join("\n");
}
