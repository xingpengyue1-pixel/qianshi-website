import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parse } from "node-html-parser";
import { embeddedPlainText, extractPngText } from "./png-text.mjs";
import { listHtmlFiles } from "./references.mjs";

// 公开页红线。只匹配已从审阅稿撤下的主张和收集入口。
// 否定只豁免它真正否定的那一处主张：同一句、同一块。中间可以是助词、
// 称呼类动词，或带着量词、名词的红线短语，例如「不写日销3张即可保本」。
// 上一段的「不构成承诺」不能豁免下一段。
// docs/、tests/、README 不在公开扫描范围内。
// 分享封面 PNG 不按源文件字节扫描。readShareCoverCopy 只读取 tEXt、zTXt、iTXt。

export const RED_LINES = [
  { id: "sync-live", re: /同步在播/g },
  { id: "account-1210", re: /1210\s*\+/g },
  { id: "leads-20k", re: /2\s*万\s*\+/g },
  { id: "zero-complaint", re: /零客诉|0\s*客诉/g },
  { id: "break-even", re: /即可保本|日销\s*3/g },
  { id: "ten-million", re: /千万级/g },
  { id: "named-carrier", re: /中国移动|中国联通|内蒙古移动/g },
  { id: "named-school", re: /艺术学院/g },
  { id: "named-partner", re: /东方国信/g },
  { id: "golf-club", re: /高尔夫|高端客勤基地/g },
  { id: "contest-three", re: /连续承办三届|三届运营商直播大赛/g },
  { id: "licensed-claim", re: /持牌经营/g },
  { id: "test-form", re: /测试表单/g },
  { id: "jinshuju", re: /jsjform\.com|金数据/g },
  { id: "fake-icp", re: /蒙ICP|ICP备/g },
  { id: "investor-cta", re: /投资洽谈|投资人/g },
  { id: "ordos-training-done", re: /首期培训已开展/g },
  { id: "ordos-undertake", re: /公司承接/g },
];

const NEGATION_RE =
  /不构成|不把|不写|不报|不设|不要|不是|不能|不会|没有|并未|并非|勿|避免|不等于/g;

const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dt",
  "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "li", "main", "nav", "ol", "p", "section", "table", "tbody",
  "td", "text", "th", "thead", "tr", "ul",
]);

const CLAUSE_PUNCT = new Set(["。", "！", "？", "!", "?", "；", "，", ",", "\n"]);

const CONJUNCTIONS = ["但是", "然而", "不过", "可是", "而且", "并且", "同时", "但", "却", "且", "也"];

// 否定和主张之间可以有这些成分。多出来的、又不是红线短语的实词，说明否定的是别的事。
const GAP_UNIT =
  /(?:[\s的地得了着过把将要被再仍正、与和或]|正在|已经|写成|说成|称为|当成|当作|看作|算成|算作|叫做|说明|任何|所有|所谓|承诺|说)/;
const GAP_OK = new RegExp(`^(?:${GAP_UNIT.source})*$`);
const GAP_PREFIX = new RegExp(`^(?:${GAP_UNIT.source})*`);

export function listPublicCopyFiles(root) {
  const html = listHtmlFiles(root);
  const imagesDir = path.join(root, "images");
  const svg = readdirSync(imagesDir)
    .filter((name) => name.endsWith(".svg"))
    .map((name) => `images/${name}`);
  return [...html, ...svg].sort();
}

const SHARE_SOURCES = [
  ["og:image", 'meta[property="og:image"]'],
  ["og:image:url", 'meta[property="og:image:url"]'],
  ["og:image:secure_url", 'meta[property="og:image:secure_url"]'],
  ["twitter:image", 'meta[name="twitter:image"]'],
  ["twitter:image:src", 'meta[name="twitter:image:src"]'],
];

function sharePngPath(root, pageUrl, content) {
  let url;
  try {
    url = new URL(content, pageUrl);
  } catch {
    return { reason: "分享图地址无法解析" };
  }
  if (url.origin !== pageUrl.origin) return { reason: "分享图不在本站，测试不下载" };
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return { reason: "分享图路径无法解码" };
  }
  const rel = path.posix.normalize(pathname.replace(/^\/+/, ""));
  if (!rel || rel === "." || rel.startsWith("../") || rel.split("/").includes("..")) {
    return { reason: "分享图路径越出站点" };
  }
  if (!rel.toLowerCase().endsWith(".png")) return { reason: "分享图不是 PNG" };
  const abs = path.resolve(root, ...rel.split("/"));
  const rootAbs = path.resolve(root);
  if (abs !== rootAbs && !abs.startsWith(`${rootAbs}${path.sep}`)) {
    return { reason: "分享图路径越出站点" };
  }
  if (!existsSync(abs)) return { reason: "分享图文件不存在" };
  return { file: rel };
}

export function listShareCovers(root) {
  const refs = [];
  const unreadable = [];
  for (const page of listHtmlFiles(root)) {
    const document = parse(readFileSync(path.join(root, page), "utf8"));
    const basis = document.querySelector("link[rel=canonical]")?.getAttribute("href")?.trim()
      || document.querySelector('meta[property="og:url"]')?.getAttribute("content")?.trim();
    if (!basis) {
      unreadable.push({ page, source: "", content: "", reason: "页面没有 canonical 或 og:url，无法确认分享图是否在本站" });
      continue;
    }
    let pageUrl;
    try {
      pageUrl = new URL(basis);
    } catch {
      unreadable.push({ page, source: "", content: basis, reason: "canonical 无法解析" });
      continue;
    }
    let found = false;
    for (const [source, selector] of SHARE_SOURCES) {
      for (const meta of document.querySelectorAll(selector)) {
        found = true;
        const content = meta.getAttribute("content")?.trim() ?? "";
        if (!content) {
          unreadable.push({ page, source, content, reason: "分享图地址为空" });
          continue;
        }
        const resolved = sharePngPath(root, pageUrl, content);
        if (resolved.file) refs.push({ page, source, content, file: resolved.file });
        else unreadable.push({ page, source, content, reason: resolved.reason });
      }
    }
    if (!found) {
      unreadable.push({ page, source: "", content: "", reason: "页面没有 og:image 或 twitter:image" });
    }
  }
  const files = [...new Set(refs.map((ref) => ref.file))].sort();
  return { files, refs, unreadable };
}

export function readShareCoverCopy(root) {
  const listed = listShareCovers(root);
  const covers = listed.files.map((file) => {
    const parsed = extractPngText(readFileSync(path.join(root, file)));
    const text = embeddedPlainText(parsed);
    return {
      file,
      chunkTypes: parsed.chunkTypes,
      texts: parsed.texts,
      unrecognizedChunks: parsed.unrecognizedChunks,
      text,
      hits: findRedLines(text),
    };
  });
  return { files: listed.files, refs: listed.refs, unreadable: listed.unreadable, covers };
}

function conjunctionCut(out, charBefore) {
  for (const conj of CONJUNCTIONS) {
    if (!out.startsWith(conj)) continue;
    if ((conj === "但" || conj === "但是") && charBefore === "不") return 0;
    return conj.length;
  }
  return 0;
}

function clauseBefore(text, index) {
  let out = "";
  let i = index;
  while (i > 0 && out.length < 80) {
    const ch = text[i - 1];
    if (ch === ">") {
      const start = text.lastIndexOf("<", i - 1);
      if (start < 0) return out;
      const raw = text.slice(start, i);
      const named = /^<\s*\/?\s*([a-zA-Z0-9]+)/.exec(raw);
      if (named && BLOCK_TAGS.has(named[1].toLowerCase())) return out;
      i = start;
      continue;
    }
    if (CLAUSE_PUNCT.has(ch)) return out;
    out = ch + out;
    i -= 1;
    const cut = conjunctionCut(out, i > 0 ? text[i - 1] : "");
    if (cut > 0) return out.slice(cut);
  }
  return out;
}

function negationGoverns(clause) {
  if (!clause) return false;
  NEGATION_RE.lastIndex = 0;
  let last = null;
  for (const match of clause.matchAll(NEGATION_RE)) {
    if (match[0] === "避免" && clause.slice(Math.max(0, match.index - 2), match.index) === "不可") {
      continue;
    }
    last = match;
  }
  if (!last) return false;
  const gap = clause.slice(last.index + last[0].length);
  if (GAP_OK.test(gap)) return true;
  const pieces = gap.split(/[、与和或]/).map((part) => part.trim()).filter(Boolean);
  return pieces.length > 0 && pieces.every(pieceIsNegatedClaim);
}

function redLineAtStart(text) {
  let best = "";
  for (const rule of RED_LINES) {
    const matched = new RegExp(`^(?:${rule.re.source})`).exec(text);
    if (matched && matched[0].length > best.length) best = matched[0];
  }
  return best;
}

// 「日销3张」「1210+账号」是同一句被否定的主张，不必整段等于裸正则。
function pieceIsNegatedClaim(piece) {
  let rest = piece.trim();
  let sawClaim = false;
  while (rest) {
    const stripped = rest.replace(GAP_PREFIX, "");
    if (stripped.length !== rest.length) {
      rest = stripped;
      if (!rest) return true;
      continue;
    }
    const claim = redLineAtStart(rest);
    if (!claim) return sawClaim && /^[\u4e00-\u9fffA-Za-z0-9+＋]*$/.test(rest);
    sawClaim = true;
    rest = rest.slice(claim.length);
  }
  return sawClaim;
}

export function findRedLines(text) {
  const hits = [];
  for (const rule of RED_LINES) {
    rule.re.lastIndex = 0;
    for (const match of text.matchAll(rule.re)) {
      if (negationGoverns(clauseBefore(text, match.index))) continue;
      hits.push({ id: rule.id, index: match.index, text: match[0] });
    }
  }
  if (/<iframe\b[^>]*(?:jsjform\.com|jinshuju\.com)/i.test(text)) {
    hits.push({ id: "iframe-collector", index: text.search(/<iframe\b/i), text: "iframe" });
  }
  if (/<form\b/i.test(text)) {
    hits.push({ id: "html-form", index: text.search(/<form\b/i), text: "form" });
  }
  if (/href\s*=\s*["'][^"']*jsjform\.com/i.test(text)) {
    hits.push({ id: "form-link", index: text.search(/jsjform\.com/i), text: "jsjform.com" });
  }
  return hits;
}
