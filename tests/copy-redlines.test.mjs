import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { findRedLines, listPublicCopyFiles, readShareCoverCopy } from "./copy-redlines.mjs";
import { embeddedPlainText, extractPngText } from "./png-text.mjs";
import { listHtmlFiles } from "./references.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const fetchCalls = [];
globalThis.fetch = async (input) => {
  fetchCalls.push(String(input));
  throw new Error("文案红线测试不应访问网络");
};

after(() => {
  assert.deepEqual(fetchCalls, [], `文案红线测试访问了网络: ${fetchCalls.join(", ")}`);
});

function read(name) {
  return readFileSync(path.join(ROOT, name), "utf8");
}

function ids(text) {
  return findRedLines(text).map((hit) => hit.id);
}

describe("文案红线检出", () => {
  it("能检出已撤下的强主张", () => {
    const sample = [
      "1210+ 账号同步在播",
      "2万+ 有效客资",
      "六年零客诉",
      "0 客诉",
      "日销 3 张激活卡即可保本",
      "千万级标杆订单",
      "为中国移动、中国联通服务",
      "推进内蒙古移动标杆订单",
      "内蒙古艺术学院已交付",
      "与东方国信协作",
      "含高尔夫会所高端客勤基地",
      "连续承办三届运营商直播大赛",
      "持牌经营",
      "标题为测试表单",
      "https://b6p2zqjy.jsjform.com/f/yt8gjZ",
      "咨询表单由金数据提供",
      "蒙ICP备12345678号",
      "运营商合作、院校共建、投资洽谈",
      "关注这条赛道的投资人",
      "首期培训已开展",
      "项目由内蒙古潜势科技有限公司承接",
    ].join("。");
    const found = new Set(ids(sample));
    for (const id of [
      "sync-live",
      "account-1210",
      "leads-20k",
      "zero-complaint",
      "break-even",
      "ten-million",
      "named-carrier",
      "named-school",
      "named-partner",
      "golf-club",
      "contest-three",
      "licensed-claim",
      "test-form",
      "jinshuju",
      "fake-icp",
      "investor-cta",
      "ordos-training-done",
      "ordos-undertake",
    ]) {
      assert.ok(found.has(id), `样例没有检出 ${id}`);
    }
  });

  it("不把合法否定和进行中状态当成红线", () => {
    const sample = [
      "不构成投资、收益或合作承诺",
      "这一页不设在线表单",
      "线索不等于采购订单",
      "服务进行中",
      "不把零客诉写成成绩",
      "本页不写即可保本",
      "用直播和短视频承接号卡与宽带",
      "具体合作以书面约定为准",
      "请拨打 186 1120 6321",
    ].join("。");
    assert.deepEqual(findRedLines(sample), []);
    assert.deepEqual(ids("不写1210+、同步在播和零客诉"), []);
    assert.deepEqual(ids("不写日销3张即可保本"), []);
    assert.deepEqual(ids("不写1210+账号同步在播"), []);
    assert.deepEqual(ids("不能称为持牌经营"), []);
    assert.deepEqual(ids("避免写成零客诉"), []);
    assert.deepEqual(ids("<p>本页不写<strong>即可保本</strong></p>"), []);
  });

  it("上一段的否定不能豁免下一段的肯定主张", () => {
    const found = new Set(ids("<p>不构成投资承诺</p><p>1210+ 账号同步在播</p>"));
    assert.ok(found.has("account-1210"));
    assert.ok(found.has("sync-live"));
    assert.ok(ids("<p>不写</p><p>即可保本</p>").includes("break-even"));
  });

  it("逗号前的无关否定不能豁免后半句", () => {
    assert.ok(ids("没有额外费用，日销3张即可保本。").includes("break-even"));
  });

  it("同一句里先否定别的事，后面的肯定主张仍要检出", () => {
    assert.ok(ids("不构成投资承诺但持牌经营。").includes("licensed-claim"));
    assert.ok(ids("没有额外费用日销3张即可保本。").includes("break-even"));
    assert.ok(ids("不可避免的零客诉").includes("zero-complaint"));
  });

  it("相邻块里的否定不能豁免下一块", () => {
    const found = new Set(ids("<div>不写即可保本</div><div>中国移动合作已落地</div>"));
    assert.ok(found.has("named-carrier"));
    assert.equal(found.has("break-even"), false);
    assert.ok(ids("<p>不构成承诺<br>六年零客诉</p>").includes("zero-complaint"));
  });

  it("能检出重新放回的第三方收集表单", () => {
    const contact = read("contact.html");
    assert.equal(ids(contact).includes("iframe-collector"), false);
    assert.equal(ids(contact).includes("html-form"), false);
    const iframe = `${contact}<iframe src="https://b6p2zqjy.jsjform.com/f/yt8gjZ"></iframe>`;
    assert.ok(ids(iframe).includes("iframe-collector"));
    assert.ok(ids(iframe).includes("jinshuju"));
    const form = `${contact}<form><input name="tel" placeholder="手机"></form>`;
    assert.ok(ids(form).includes("html-form"));
    const link = `${contact}<a href="https://b6p2zqjy.jsjform.com/f/yt8gjZ">在新窗口打开表单</a>`;
    assert.ok(ids(link).includes("form-link"));
  });

  it("把主张插回公开页文本时能检出，原文本身没有这些主张", () => {
    const home = read("index.html");
    assert.deepEqual(findRedLines(home), []);
    const poisoned = home.replace("</h1>", "</h1><p>1210+ 账号同步在播。六年零客诉。</p>");
    const found = new Set(ids(poisoned));
    assert.ok(found.has("sync-live"));
    assert.ok(found.has("account-1210"));
    assert.ok(found.has("zero-complaint"));
  });
});

describe("公开扫描范围", () => {
  it("审阅文档引用了改前原文，因此不能把文档算进公开页", () => {
    const files = listPublicCopyFiles(ROOT);
    assert.equal(files.some((name) => name.startsWith("docs/")), false);
    assert.equal(files.includes("README.md"), false);
    // 封面 PNG 不按 UTF-8 源文件扫描。文本块由 readShareCoverCopy 提取后再送进红线。
    assert.equal(files.includes("images/og-cover.png"), false);
    const review = read("docs/copy-review-2026-11-21.md");
    const found = new Set(ids(review));
    assert.ok(found.has("sync-live"));
    assert.ok(found.has("break-even"));
    assert.ok(found.has("investor-cta"));
  });

  it("当前公开 HTML 和 SVG 没有红线", () => {
    const files = listPublicCopyFiles(ROOT);
    assert.ok(files.includes("index.html"));
    assert.ok(files.includes("contact.html"));
    assert.ok(files.includes("images/hero-matrix.svg"));
    assert.ok(files.includes("images/case-dashboard.svg"));
    const failures = [];
    for (const name of files) {
      const hits = findRedLines(read(name));
      if (hits.length) failures.push(`${name}: ${hits.map((hit) => hit.id).join(", ")}`);
    }
    assert.deepEqual(failures, []);
  });
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const body = Buffer.from(data);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuf, body])) >>> 0);
  return Buffer.concat([length, typeBuf, body, checksum]);
}

function minimalPng(extraChunks) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  const pixels = deflateSync(Buffer.from([0, 0]));
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    ...extraChunks,
    pngChunk("IDAT", pixels),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function textChunk(keyword, text) {
  return pngChunk("tEXt", Buffer.concat([
    Buffer.from(keyword, "latin1"),
    Buffer.from([0]),
    Buffer.from(text, "latin1"),
  ]));
}

function zTextChunk(keyword, text) {
  return pngChunk("zTXt", Buffer.concat([
    Buffer.from(keyword, "latin1"),
    Buffer.from([0, 0]),
    deflateSync(Buffer.from(text, "latin1")),
  ]));
}

function iTextChunk(keyword, text, { compress = false, lang = "zh-CN", translated = "" } = {}) {
  const raw = Buffer.from(text, "utf8");
  return pngChunk("iTXt", Buffer.concat([
    Buffer.from(keyword, "latin1"),
    Buffer.from([0, compress ? 1 : 0, 0]),
    Buffer.from(lang, "ascii"),
    Buffer.from([0]),
    Buffer.from(translated, "utf8"),
    Buffer.from([0]),
    compress ? deflateSync(raw) : raw,
  ]));
}

describe("分享封面文本块", () => {
  it("tEXt 和 zTXt 里的主张会进红线", () => {
    const plain = extractPngText(minimalPng([textChunk("Comment", "1210+")]));
    assert.ok(ids(embeddedPlainText(plain)).includes("account-1210"));
    const compressed = extractPngText(minimalPng([
      zTextChunk("Source", "https://b6p2zqjy.jsjform.com/f/yt8gjZ"),
    ]));
    assert.equal(compressed.texts[0].text, "https://b6p2zqjy.jsjform.com/f/yt8gjZ");
    assert.ok(ids(embeddedPlainText(compressed)).includes("jinshuju"));
  });

  it("iTXt 的 UTF-8 正文和翻译关键字会进红线，压缩后也能读", () => {
    const parsed = extractPngText(minimalPng([
      iTextChunk("Description", "1210+ 账号同步在播", { compress: true, translated: "零客诉" }),
    ]));
    assert.equal(parsed.texts[0].text, "1210+ 账号同步在播");
    assert.equal(parsed.texts[0].translated, "零客诉");
    assert.equal(parsed.texts[0].lang, "zh-CN");
    const found = new Set(ids(embeddedPlainText(parsed)));
    assert.ok(found.has("account-1210"));
    assert.ok(found.has("sync-live"));
    assert.ok(found.has("zero-complaint"));
    const raw = extractPngText(minimalPng([iTextChunk("Description", "持牌经营")]));
    assert.ok(ids(embeddedPlainText(raw)).includes("licensed-claim"));
  });

  it("文本块里的否定仍然豁免，下一块的肯定主张不跟着豁免", () => {
    const parsed = extractPngText(minimalPng([
      iTextChunk("Description", "不写即可保本"),
      iTextChunk("Description", "持牌经营"),
    ]));
    assert.deepEqual(ids(embeddedPlainText({ texts: [parsed.texts[0]] })), []);
    const found = new Set(ids(embeddedPlainText(parsed)));
    assert.equal(found.has("break-even"), false);
    assert.ok(found.has("licensed-claim"));
  });

  it("像素块和别的块不会被当成已经提取出的文字", () => {
    const phys = Buffer.alloc(9);
    phys.writeUInt32BE(2835, 0);
    phys.writeUInt32BE(2835, 4);
    phys[8] = 1;
    const parsed = extractPngText(minimalPng([
      pngChunk("pHYs", phys),
      pngChunk("IDAT", deflateSync(Buffer.from("持牌经营"))),
      pngChunk("eXIf", Buffer.from("ImageDescription\0持牌经营", "utf8")),
    ]));
    assert.deepEqual(parsed.texts, []);
    assert.deepEqual(parsed.unrecognizedChunks, ["eXIf"]);
    assert.deepEqual(findRedLines(embeddedPlainText(parsed)), []);
    assert.ok(parsed.chunkTypes.includes("pHYs"));
    assert.ok(parsed.chunkTypes.includes("IDAT"));
  });

  it("坏的 PNG 会报出来，而不是当成没有文字", () => {
    assert.throws(() => extractPngText(Buffer.from("not a png")), /不是 PNG/);
    const png = minimalPng([textChunk("Comment", "1210+")]);
    const typeAt = png.indexOf("tEXt");
    png[typeAt + 4] ^= 0x01;
    assert.throws(() => extractPngText(png), /CRC/);
  });

  it("写在 IEND 后面的文本块也会读到", () => {
    const png = Buffer.concat([minimalPng([]), textChunk("Comment", "jsjform.com")]);
    assert.ok(ids(embeddedPlainText(extractPngText(png))).includes("jinshuju"));
  });

  it("当前 og-cover.png 没有可提取的文本块", () => {
    const listed = readShareCoverCopy(ROOT);
    const cover = listed.covers.find((item) => item.file === "images/og-cover.png");
    assert.ok(cover);
    // 块只有 IHDR、IDAT、IEND。画面上的标题和口号是光栅，不是文本块。
    // 这里不上 OCR，也不把目视到的字写进提取结果。
    assert.deepEqual(cover.chunkTypes, ["IHDR", "IDAT", "IEND"]);
    assert.deepEqual(cover.texts, []);
    assert.deepEqual(cover.unrecognizedChunks, []);
    assert.equal(cover.text, "");
    assert.deepEqual(cover.hits, []);
  });

  it("每个公开页的分享封面都把提取文本送进红线", () => {
    const listed = readShareCoverCopy(ROOT);
    const pages = listHtmlFiles(ROOT);
    const covered = new Set(listed.refs.map((ref) => ref.page));
    assert.deepEqual(listed.unreadable, []);
    assert.deepEqual(pages.filter((page) => !covered.has(page)), []);
    assert.ok(listed.files.includes("images/og-cover.png"));
    assert.ok(listed.refs.every((ref) => ref.file.endsWith(".png") && listed.files.includes(ref.file)));
    const failures = [];
    for (const cover of listed.covers) {
      if (cover.unrecognizedChunks.length) {
        failures.push(`${cover.file}: 有未读取的块 ${cover.unrecognizedChunks.join(", ")}`);
      }
      if (cover.hits.length) {
        failures.push(`${cover.file}: ${cover.hits.map((hit) => hit.id).join(", ")}`);
      }
    }
    assert.deepEqual(failures, []);
  });
});
