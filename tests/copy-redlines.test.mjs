import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { findRedLines, listPublicCopyFiles } from "./copy-redlines.mjs";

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
    // 分享封面是 1200×630 的光栅 PNG，块只有 IHDR、IDAT、IEND，没有 tEXt/iTXt/zTXt。
    // 像素里的字不能用现成工具读出来。这组测试不上 OCR，封面文字仍是盲区。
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
