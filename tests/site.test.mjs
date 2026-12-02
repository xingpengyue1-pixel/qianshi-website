import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { FileSystemConfigLoader, HtmlValidate } from "html-validate";
import { parse } from "node-html-parser";
import { listHtmlFiles as listHtmlFilesIn, reportExternalFailure, resolveLocal, visitReferences } from "./references.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED_PAGES = ["index.html", "products.html", "about.html", "contact.html"];

const htmlvalidate = new HtmlValidate(new FileSystemConfigLoader());

// 默认套件不访问网络。实请求在 tests/external-links.test.mjs，由 npm run test:links 单独跑。
const fetchCalls = [];
globalThis.fetch = async (input) => {
  fetchCalls.push(String(input));
  throw new Error("默认测试不应访问网络");
};

after(() => {
  assert.deepEqual(fetchCalls, [], `默认测试访问了网络: ${fetchCalls.join(", ")}`);
});

function listHtmlFiles(dir = ROOT) {
  return listHtmlFilesIn(ROOT, dir);
}

function sitePrefix(file) {
  return "../".repeat(file.split("/").length - 1);
}

const SITE = "https://qianxin-zaoshi.com";

function pageUrl(file) {
  if (file === "index.html") return `${SITE}/`;
  if (file.endsWith("/index.html")) return `${SITE}/${file.slice(0, -"index.html".length)}`;
  return `${SITE}/${file}`;
}

function readPage(name) {
  return readFileSync(path.join(ROOT, name), "utf8");
}

function loadPage(name) {
  return parse(readPage(name));
}

function idsIn(file) {
  const document = loadPage(file);
  const counts = new Map();
  for (const el of document.querySelectorAll("[id]")) {
    const id = el.getAttribute("id");
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

const idCache = new Map();
function idsFor(file) {
  if (!idCache.has(file)) idCache.set(file, idsIn(file));
  return idCache.get(file);
}

describe("百度统计", () => {
  const HM_ID = "5c783df2aa3a297a00b5cd82e703ccd9";

  for (const name of listHtmlFiles()) {
    it(`${name} 包含百度统计 hm.js`, () => {
      const html = readPage(name);
      const headEnd = html.indexOf("</head>");
      assert.ok(headEnd !== -1, `${name} 缺少 </head>`);
      assert.ok(
        html.slice(0, headEnd).includes(`https://hm.baidu.com/hm.js?${HM_ID}`),
        `${name} 的 head 缺少百度统计 ${HM_ID}`,
      );
    });
  }
});

describe("页面清单", () => {
  it("根目录包含四张关键页面", () => {
    const files = listHtmlFiles();
    for (const name of REQUIRED_PAGES) {
      assert.ok(files.includes(name), `缺少 ${name}`);
    }
  });

  it("根目录包含外贸培训和贸易对接", () => {
    const files = listHtmlFiles();
    for (const name of ["export-training.html", "trade-matching.html"]) {
      assert.ok(files.includes(name), `缺少 ${name}`);
    }
  });
});

describe("HTML 校验", () => {
  for (const name of listHtmlFiles()) {
    it(`${name} 通过 html-validate`, async () => {
      const report = await htmlvalidate.validateFile(path.join(ROOT, name));
      const details = report.results
        .flatMap((result) => result.messages.map((message) => `${message.ruleId} ${message.line}:${message.column} ${message.message}`))
        .join("\n");
      assert.equal(report.valid, true, details);
    });
  }
});

describe("文档骨架", () => {
  for (const name of listHtmlFiles()) {
    it(`${name} 具备语言、标题、描述、图标和唯一 h1`, () => {
      const html = readPage(name);
      const document = parse(html);
      assert.match(html, /^<!DOCTYPE html>/i, `${name} 缺少 doctype`);
      assert.equal(document.querySelector("html")?.getAttribute("lang"), "zh-CN");
      assert.ok(document.querySelector("meta[charset]"), `${name} 缺少 charset`);
      assert.match(document.querySelector("meta[name=viewport]")?.getAttribute("content") || "", /width=device-width/);
      const title = document.querySelector("title")?.text?.trim();
      assert.ok(title && title.includes("潜势"), `${name} 的 title 异常: ${title}`);
      const description = document.querySelector("meta[name=description]")?.getAttribute("content")?.trim();
      assert.ok(description && description.length > 10, `${name} 缺少 meta description`);
      assert.equal(document.querySelectorAll("h1").length, 1, `${name} 应有且仅有一个 h1`);
      assert.equal(document.querySelector("link[rel=icon]")?.getAttribute("href"), `${sitePrefix(name)}images/logo-mark.svg`);
    });

    it(`${name} 有页头、页脚、品牌回首页和移动菜单`, () => {
      const document = loadPage(name);
      assert.ok(document.querySelector("header.site-header"));
      assert.ok(document.querySelector("footer"));
      assert.equal(document.querySelector("a.brand")?.getAttribute("href"), `${sitePrefix(name)}index.html`);
      assert.ok(document.querySelector("a.brand img")?.getAttribute("alt"));
      const menu = document.querySelector("#menuBtn");
      assert.equal(menu?.getAttribute("aria-label"), "菜单");
      assert.equal(menu?.getAttribute("aria-expanded"), "false");
      assert.ok(document.querySelector("#mobileMenu"));
    });
  }
});

describe("导航", () => {
  const shared = ["products.html", "about.html", "contact.html"];

  it("首页导航指向站内栏目", () => {
    const document = loadPage("index.html");
    for (const selector of [".nav-links", "#mobileMenu"]) {
      const hrefs = document.querySelectorAll(`${selector} a`).map((anchor) => anchor.getAttribute("href"));
      for (const href of [...shared, "#moat", "#cases"]) {
        assert.ok(hrefs.includes(href), `index.html ${selector} 缺少 ${href}`);
      }
    }
  });

  for (const name of ["products.html", "about.html", "contact.html", "export-training.html", "trade-matching.html"]) {
    it(`${name} 导航能回到首页栏目`, () => {
      const document = loadPage(name);
      for (const selector of [".nav-links", "#mobileMenu"]) {
        const hrefs = document.querySelectorAll(`${selector} a`).map((anchor) => anchor.getAttribute("href"));
        for (const href of [...shared, "index.html#moat", "index.html#cases"]) {
          assert.ok(hrefs.includes(href), `${name} ${selector} 缺少 ${href}`);
        }
      }
    });
  }

  it("每个页面的页头导航都有方法论", () => {
    for (const name of listHtmlFiles()) {
      const expected = name.startsWith("insights/")
        ? "index.html"
        : `${"../".repeat(name.split("/").length - 1)}insights/index.html`;
      const document = loadPage(name);
      for (const selector of [".nav-links", "#mobileMenu"]) {
        const link = document.querySelectorAll(`${selector} a`).find((anchor) => anchor.text.includes("方法论"));
        assert.ok(link, `${name} ${selector} 缺少「方法论」`);
        assert.equal(link.getAttribute("href"), expected, `${name} ${selector} 的方法论链接不对`);
      }
    }
  });

  it("展开的移动菜单限制在视口内并可滚动", () => {
    for (const name of listHtmlFiles()) {
      const css = [...readPage(name).matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join("\n");
      const rule = css.match(/\.mobile-menu\.open\{([^}]*)\}/);
      assert.ok(rule, `${name} 缺少 .mobile-menu.open`);
      assert.match(rule[1], /max-height\s*:\s*calc\(100vh - 72px\)/, `${name} 的菜单没有视口高度上限`);
      assert.match(rule[1], /overflow-y\s*:\s*auto/, `${name} 的菜单不能滚动`);
    }
  });

  it("每个页面的页头导航都有案例", () => {
    for (const name of listHtmlFiles()) {
      const expected = name.startsWith("cases/")
        ? "index.html"
        : name.includes("/")
          ? "../cases/index.html"
          : "cases/index.html";
      const document = loadPage(name);
      for (const selector of [".nav-links", "#mobileMenu"]) {
        const link = document.querySelectorAll(`${selector} a`).find((anchor) => anchor.text.trim() === "案例");
        assert.ok(link, `${name} ${selector} 缺少「案例」`);
        assert.equal(link.getAttribute("href"), expected, `${name} ${selector} 的案例链接不对`);
      }
    }
  });
});

describe("SEO", () => {
  it("robots.txt 允许抓取并指向站点地图", () => {
    const robots = readFileSync(path.join(ROOT, "robots.txt"), "utf8").replace(/\r\n/g, "\n");
    assert.match(robots, /^User-agent:\s*\*\s*$/m);
    assert.match(robots, /^Allow:\s*\/\s*$/m);
    assert.equal(robots.includes("Disallow:"), false);
    assert.match(robots, /^Sitemap:\s*https:\/\/qianxin-zaoshi\.com\/sitemap\.xml\s*$/m);
  });

  it("sitemap.xml 覆盖每一个 HTML 页面", () => {
    const xml = readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
    const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((match) => match[1]);
    assert.deepEqual(locs.slice().sort(), listHtmlFiles().map(pageUrl).sort());
  });

  it("分享封面是 1200×630 的 PNG", () => {
    const file = path.join(ROOT, "images/og-cover.png");
    const bytes = readFileSync(file);
    assert.equal(bytes.toString("ascii", 1, 4), "PNG");
    assert.equal(bytes.readUInt32BE(16), 1200);
    assert.equal(bytes.readUInt32BE(20), 630);
  });

  for (const name of listHtmlFiles()) {
    it(`${name} 有 canonical、Open Graph 和 twitter:card`, () => {
      const document = loadPage(name);
      const title = document.querySelector("title")?.text?.trim();
      const description = document.querySelector("meta[name=description]")?.getAttribute("content")?.trim();
      const url = pageUrl(name);
      assert.equal(document.querySelector("link[rel=canonical]")?.getAttribute("href"), url);
      const og = (property) => document.querySelector(`meta[property="og:${property}"]`)?.getAttribute("content")?.trim();
      assert.equal(og("title"), title);
      assert.equal(og("description"), description);
      const article = (name.startsWith("insights/") || name.startsWith("cases/")) && !name.endsWith("/index.html");
      assert.equal(og("type"), article ? "article" : "website");
      assert.equal(og("url"), url);
      assert.equal(og("image"), `${SITE}/images/og-cover.png`);
      assert.equal(og("locale"), "zh_CN");
      assert.equal(document.querySelector('meta[name="twitter:card"]')?.getAttribute("content")?.trim(), "summary_large_image");
    });
  }
});

describe("PR #9 案例 SEO 与内链", () => {
  const articles = [
    "cases/group-buy-script-check.html",
    "cases/hall-local-content.html",
    "cases/store-visit-production.html",
  ];
  const pages = ["cases/index.html", ...articles];
  // PR #9 原始提交 8d5949b 的提交日期，日期不取测试运行时间。
  const commitDate = "2026-11-08";
  const modifiedDate = (name) => name === "cases/index.html" ? "2026-11-20" : commitDate;

  for (const name of pages) {
    it(`${name} 有唯一的摘要、canonical 和完整分享信息`, () => {
      const document = loadPage(name);
      for (const selector of [
        'meta[name="description"]',
        'link[rel="canonical"]',
        ...["type", "title", "description", "url", "image"].map((key) => `meta[property="og:${key}"]`),
      ]) {
        assert.equal(document.querySelectorAll(selector).length, 1, `${name}: ${selector}`);
      }
      const description = document.querySelector('meta[name="description"]').getAttribute("content").trim();
      const length = [...description].length;
      assert.ok(length >= 70 && length <= 120, `${name} 摘要为 ${length} 字`);
      assert.equal(document.querySelector('link[rel="canonical"]').getAttribute("href"), pageUrl(name));
      const og = (key) => document.querySelector(`meta[property="og:${key}"]`).getAttribute("content");
      assert.equal(og("title"), document.querySelector("title").text.trim());
      assert.equal(og("description"), description);
      assert.equal(og("url"), pageUrl(name));
      assert.equal(og("type"), articles.includes(name) ? "article" : "website");
      const image = new URL(og("image"));
      assert.equal(image.origin, SITE);
      assert.ok(existsSync(path.join(ROOT, decodeURIComponent(image.pathname))), `${name} 分享图不存在`);
    });

    it(`${name} 的 Article JSON-LD 可解析且与页面一致`, () => {
      const document = loadPage(name);
      const scripts = document.querySelectorAll('script[type="application/ld+json"]');
      assert.equal(scripts.length, 1, `${name} 应有一份结构化数据`);
      const article = JSON.parse(scripts[0].text);
      assert.equal(article["@context"], "https://schema.org");
      assert.equal(article["@type"], "Article");
      assert.equal(article.headline, document.querySelector("h1").text.trim());
      assert.equal(article.description, document.querySelector('meta[name="description"]').getAttribute("content"));
      for (const key of ["datePublished", "dateModified"]) {
        assert.equal(article[key], key === "dateModified" ? modifiedDate(name) : commitDate);
        assert.equal(new Date(article[key]).toISOString().slice(0, 10), article[key]);
      }
      for (const key of ["author", "publisher"]) {
        assert.deepEqual(article[key], { "@type": "Organization", name: "内蒙古潜势科技有限公司" });
      }
      assert.deepEqual(article.mainEntityOfPage, { "@type": "WebPage", "@id": pageUrl(name) });
    });

    it(`${name} 标题不跳级、图片有 alt、内链目标存在`, () => {
      const document = loadPage(name);
      assert.equal(document.querySelectorAll("h1").length, 1);
      let previousLevel = 0;
      for (const heading of document.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
        const level = Number(heading.tagName.slice(1));
        assert.ok(level <= previousLevel + 1, `${name} 标题跳级: ${heading.text}`);
        previousLevel = level;
      }
      for (const image of document.querySelectorAll("img")) {
        assert.ok(image.getAttribute("alt")?.trim(), `${name} 图片缺少 alt`);
      }
      for (const anchor of document.querySelectorAll("a[href]")) {
        const url = new URL(anchor.getAttribute("href"), pageUrl(name));
        if (url.origin !== SITE) continue;
        const local = resolveLocal(name, `${url.pathname}${url.search}${url.hash}`);
        assert.ok(existsSync(path.join(ROOT, local.rel)), `${name} 内链不存在: ${url.href}`);
        if (local.hash) assert.equal(idsFor(local.rel).get(local.hash), 1, `${name} 锚点不存在: ${url.href}`);
      }
    });
  }

  for (const name of articles) {
    it(`${name} 文末互链另两篇与案例首页，正文链接到现有服务页`, () => {
      const document = loadPage(name);
      assert.ok(document.querySelectorAll("article h2").some((heading) => heading.text.trim() === "相关案例"));
      const related = document.querySelectorAll("article .related a").map((anchor) => resolveLocal(name, anchor.getAttribute("href")).rel);
      for (const target of pages.filter((file) => file !== name)) {
        assert.ok(related.includes(target), `${name} 缺少相关案例 ${target}`);
      }
      const serviceLinks = document.querySelectorAll('article p a[href="../products.html"]');
      assert.ok(serviceLinks.length > 0, `${name} 正文缺少对应服务页链接`);
    });
  }

  it("案例首页及三篇方法文章的 sitemap lastmod 对应更新时间", () => {
    const sitemap = parse(readFileSync(path.join(ROOT, "sitemap.xml"), "utf8"));
    for (const name of pages) {
      const entries = sitemap.querySelectorAll("url").filter((entry) => entry.querySelector("loc")?.text === pageUrl(name));
      assert.equal(entries.length, 1, `${name} 应在 sitemap 中出现一次`);
      assert.equal(entries[0].querySelector("lastmod")?.text, modifiedDate(name));
    }
  });
});

describe("方法论", () => {
  const articles = [
    ["asset-loop.html", "方法论资产化：7 圈循环与 5 段法"],
    ["reverse-pitfalls.html", "反向沉淀与 5 个坑"],
    ["douyin-script.html", "案例：抖音短视频脚本生成器"],
    ["topic-miner.html", "案例：短视频选题挖掘器"],
  ];

  it("目录列出四篇文章,文末链到方法论仓库", () => {
    const index = loadPage("insights/index.html");
    const hrefs = index.querySelectorAll("a").map((anchor) => anchor.getAttribute("href"));
    for (const [href, title] of articles) {
      assert.ok(hrefs.includes(href), `目录缺少 ${href}`);
      const page = loadPage(`insights/${href}`);
      assert.equal(page.querySelector("h1").text.trim(), title);
      const source = page.querySelectorAll("a").find((anchor) => anchor.getAttribute("href") === "https://github.com/xingpengyue1-pixel/qianshi-methodology");
      assert.ok(source, `${href} 没有链到方法论仓库`);
      assert.match(source.getAttribute("rel") || "", /\bnoopener\b/);
    }
  });
});

describe("企业出海服务", () => {
  it("从首页及案例目录可进入案例，项目状态和承接主体清楚", () => {
    const href = "cases/ordos-export-services.html";
    const home = loadPage("index.html");
    assert.ok(home.querySelector('#products a[href="products.html#cross-border"]'));
    assert.ok(home.querySelector('#cases a[href="cases/ordos-export-services.html"]'));
    assert.ok(loadPage("cases/index.html").querySelector('a[href="ordos-export-services.html"]'));
    const service = loadPage("products.html").querySelector("#cross-border");
    assert.equal(service.querySelectorAll("dt").length, 4);
    assert.ok(service.querySelector('a[href="cases/ordos-export-services.html"]'));
    const project = loadPage(href).querySelector("article");
    assert.match(project.text, /服务进行中/);
    assert.match(project.text, /内蒙古潜势科技有限公司/);
    assert.match(project.text, /鄂尔多斯高新技术产业开发区投资促进局/);
    assert.match(project.text, /2026年12月1日/);
    assert.match(project.text, /东胜区/);
    assert.match(project.text, /93家企业/);
    assert.match(project.text, /110名代表/);
    assert.match(project.text, /213人次/);
    assert.match(project.text, /赵智兵/);
    assert.match(project.text, /外贸基础与中国对外经济趋势/);
    assert.doesNotMatch(project.text, /PXZB-|中标金额|已完成验收|订单金额|200\s*万|超额完成/);
    assert.ok(project.querySelector('a[href="../products.html#cross-border"]'));
    assert.ok(project.querySelector('a[href="../contact.html"]'));
    assert.ok(project.querySelector('a[href="../export-training.html"]'));
    assert.ok(project.querySelector('a[href="../trade-matching.html"]'));
    assert.match(loadPage("cases/index.html").querySelector('a[href="ordos-export-services.html"]').text, /投资促进局/);
    for (const name of ["export-training.html", "trade-matching.html", "products.html", "index.html"]) {
      assert.ok(loadPage(name).querySelector('a[href="cases/ordos-export-services.html"]'), `${name} 未链到该案例`);
    }
    const sitemap = readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
    assert.match(sitemap, /cases\/ordos-export-services\.html<\/loc><lastmod>2026-12-01<\/lastmod>/);
  });
});

describe("外贸培训与贸易对接", () => {
  const offerings = [
    ["export-training.html", "外贸培训"],
    ["trade-matching.html", "贸易对接"],
  ];
  const cautious = [
    "即可保本",
    "零客诉",
    "同步在播",
    "1210",
    "千万级",
    "持牌经营",
    "备案号",
    "保证成交",
    "保证订单",
    "保成交",
  ];

  function assertCautious(file, text) {
    for (const phrase of cautious) {
      assert.equal(text.includes(phrase), false, `${file} 含「${phrase}」`);
    }
    assert.doesNotMatch(text, /2\s*万/, `${file} 含「2万」`);
  }

  function prefix(name) {
    return "../".repeat(name.split("/").length - 1);
  }

  it("每个页面的页头和移动菜单都能进入两个版块", () => {
    for (const name of listHtmlFiles()) {
      const document = loadPage(name);
      for (const selector of [".nav-links", "#mobileMenu"]) {
        const links = document.querySelectorAll(`${selector} a`);
        for (const [file, label] of offerings) {
          const link = links.find((anchor) => anchor.text.trim() === label);
          assert.ok(link, `${name} ${selector} 缺少「${label}」`);
          assert.equal(link.getAttribute("href"), `${prefix(name)}${file}`, `${name} ${selector} 的「${label}」链接不对`);
          const active = (link.getAttribute("class") || "").split(/\s+/).includes("active");
          assert.equal(active, selector === ".nav-links" && name === file, `${name} ${selector} 的「${label}」高亮不对`);
        }
      }
    }
  });

  it("两个版块各自只高亮自己的页头项", () => {
    for (const [file, label] of offerings) {
      const active = loadPage(file)
        .querySelectorAll(".nav-links a.nav-link")
        .filter((anchor) => (anchor.getAttribute("class") || "").split(/\s+/).includes("active"));
      assert.equal(active.length, 1, `${file} 应只有一个页头高亮`);
      assert.equal(active[0].text.trim(), label);
      assert.equal(active[0].getAttribute("href"), file);
    }
  });

  it("首页用同等入口进入两个版块，页脚也能进入", () => {
    const home = loadPage("index.html");
    const entries = home.querySelectorAll("[data-trade-entries] > a");
    assert.equal(entries.length, 2);
    for (const [index, [file, label]] of offerings.entries()) {
      assert.equal(entries[index].getAttribute("href"), file);
      assert.equal(entries[index].querySelector("h3")?.text.trim(), label);
    }
    const footerHrefs = home.querySelectorAll("footer a").map((anchor) => anchor.getAttribute("href"));
    for (const [file] of offerings) {
      assert.ok(footerHrefs.includes(file), `首页页脚缺少 ${file}`);
    }
  });

  it("业务页出海小节和两个版块的页脚互相链到", () => {
    const service = loadPage("products.html").querySelector("#cross-border");
    for (const [file, label] of offerings) {
      const link = service.querySelector(`a[href="${file}"]`);
      assert.ok(link, `出海小节缺少 ${file}`);
      assert.match(link.text, new RegExp(label));
    }
    const trainingFooter = loadPage("export-training.html").querySelectorAll("footer a").map((anchor) => anchor.getAttribute("href"));
    const matchingFooter = loadPage("trade-matching.html").querySelectorAll("footer a").map((anchor) => anchor.getAttribute("href"));
    assert.ok(trainingFooter.includes("trade-matching.html"));
    assert.ok(trainingFooter.includes("contact.html"));
    assert.ok(matchingFooter.includes("export-training.html"));
    assert.ok(matchingFooter.includes("contact.html"));
  });

  it("两个版块只作业务介绍，不写课表价目、成绩和不可核实口径", () => {
    for (const [file, label] of offerings) {
      const page = loadPage(file);
      assert.equal(page.querySelector("h1").text.trim(), label);
      const article = page.querySelector("article");
      assert.match(article.text, /不承诺订单或成交/);
      assertCautious(file, article.text);
      assertCautious(file, page.querySelector("footer").text);
      assertCautious(file, page.querySelector("meta[name=description]").getAttribute("content"));
      assert.doesNotMatch(article.text, /\d/, `${file} 的正文里还有数字`);
      assert.ok(article.querySelector('a[href="contact.html"]'), `${file} 缺少联系入口`);
    }
    assert.match(loadPage("export-training.html").querySelector("article").text, /不列课表|不是课表/);
    assert.match(loadPage("trade-matching.html").querySelector("article").text, /不公布合作方|不列合作方/);
  });
});

describe("案例", () => {
  const pages = [
    ["state-owned-matrix.html", "央国企新媒体矩阵运营"],
    ["methodology-training.html", "方法论资产化教学"],
    ["local-life-operations.html", "运营商抖音本地生活年度运营"],
    ["store-visit-production.html", "本地生活探店短视频的标准化生产流程"],
    ["group-buy-script-check.html", "团购商详与短视频脚本一致性检查"],
    ["hall-local-content.html", "运营商营业厅本地内容经营方法"],
  ];
  const sections = ["背景/挑战", "我们做了什么", "方法与交付", "成果"];
  const anonymized = pages.map(([href]) => href);
  const banned = [
    "草原云擎",
    "Cloud-Steppe",
    "中国移动",
    "中国联通",
    "中国电信",
    "内蒙古移动",
    "乌兰察布",
    "艺术学院",
    "邢鹏越",
    "18611206321",
    "186 1120",
    "蜜雪冰城",
    "字节",
    "工会",
    "万元",
    "融资",
    "Pre-A",
    "对赌",
    "阶梯付费",
    "马甲号",
    "智家通通",
    "法治头条",
    "呼和浩特",
    "赛罕",
    "iCloud",
    "DMP",
    "新疆",
    "宁夏",
    "黑龙江",
  ];

  it("目录保留六篇原案例和方法，每篇都有四段结构", () => {
    const index = loadPage("cases/index.html");
    assert.equal(index.querySelector("h1").text.trim(), "案例");
    const hrefs = index.querySelectorAll("a").map((anchor) => anchor.getAttribute("href"));
    for (const [href, title] of pages) {
      assert.ok(hrefs.includes(href), `目录缺少 ${href}`);
      const page = loadPage(`cases/${href}`);
      assert.equal(page.querySelector("h1").text.trim(), title);
      const headings = page.querySelectorAll("h2").map((heading) => heading.text.trim());
      for (const section of sections) {
        assert.ok(headings.includes(section), `${href} 缺少「${section}」`);
      }
    }
  });

  it("三篇新方法的全文在八百到一千二百字,并收在联系我们", () => {
    for (const href of [
      "store-visit-production.html",
      "group-buy-script-check.html",
      "hall-local-content.html",
    ]) {
      const page = loadPage(`cases/${href}`);
      const text = page.querySelector("article.prose").text.replace(/\s+/g, "");
      assert.ok(text.length >= 800 && text.length <= 1200, `${href} 字数为 ${text.length}`);
      const closing = page.querySelector("p.closing a");
      assert.equal(closing?.text.trim(), "联系我们");
      assert.equal(closing?.getAttribute("href"), "../contact.html");
    }
  });

  it("已撤下的方法不在发布文件、站内入口或站点地图中", () => {
    const oldSlug = "reserve-fund-audit.html";
    assert.equal(existsSync(path.join(ROOT, "cases", oldSlug)), false);
    for (const name of [...listHtmlFiles(), "sitemap.xml"]) {
      const file = readFileSync(path.join(ROOT, name), "utf8");
      assert.equal(file.includes(oldSlug), false, `${name} 仍指向已撤页面`);
      assert.doesNotMatch(file, /备用金流水审计辅助方法/);
    }
  });

  it("匿名页去掉客户、代号、金额和精确数字", () => {
    for (const href of anonymized) {
      const text = loadPage(`cases/${href}`).querySelector("article.prose").text;
      assert.doesNotMatch(text, /\d/, `${href} 的正文里还有数字`);
      for (const word of banned) {
        assert.equal(text.includes(word), false, `${href} 仍含「${word}」`);
      }
    }
  });
});

describe("关键页面元素", () => {
  it("首页包含主标题、栏目锚点和创始人", () => {
    const html = readPage("index.html");
    const document = loadPage("index.html");
    assert.match(document.querySelector("h1").text, /把专业问题接住/);
    for (const id of ["top", "products", "moat", "cases", "values", "contact"]) {
      assert.ok(document.querySelector(`#${id}`), `首页缺少 #${id}`);
    }
    assert.ok(document.querySelector("[data-stats-band]"));
    assert.ok(document.querySelector("[data-prod-grid]"));
    assert.match(html, /邢鹏越/);
    assert.equal(document.querySelector("img[alt='邢鹏越']")?.getAttribute("src"), "images/founder.svg");
    assert.equal(document.querySelector("img[alt='新媒体官方账号矩阵示意']")?.getAttribute("src"), "images/hero-matrix.svg");
  });

  it("业务页包含五段价值链", () => {
    const html = readPage("products.html");
    assert.match(loadPage("products.html").querySelector("h1").text, /五段价值链/);
    for (const snippet of [
      "国央企新媒体官方账号矩阵化运营",
      "权威与专业内容传播",
      "佣金争夺战",
      "本地生活、文旅及家庭业务协同",
      "潜势咨询",
    ]) {
      assert.ok(html.includes(snippet), `业务页缺少「${snippet}」`);
    }
  });

  it("关于页包含品牌、团队和时间线", () => {
    const html = readPage("about.html");
    const document = loadPage("about.html");
    assert.match(document.querySelector("h1").text, /一体化组织/);
    assert.ok(document.querySelector(".timeline"));
    assert.ok(document.querySelector(".founder-card"));
    assert.equal(document.querySelector("img[alt='邢鹏越']")?.getAttribute("src"), "images/founder.svg");
    for (const snippet of ["潜势二字,源出乾卦", "2020", "2025", "2027"]) {
      assert.ok(html.includes(snippet), `关于页缺少「${snippet}」`);
    }
  });

  it("联系页包含电话、地址和金数据咨询表单", () => {
    const html = readPage("contact.html");
    const document = loadPage("contact.html");
    assert.match(document.querySelector("h1").text, /运营商合作/);
    assert.ok(html.includes("香格里拉"));
    assert.ok(html.includes("邢鹏越"));
    const phone = document.querySelector("a.tel-link[href='tel:18611206321']");
    assert.equal(phone?.text.trim(), "186 1120 6321");
    assert.equal(document.querySelector("#formFields"), null);
    assert.equal(document.querySelector("#submitBtn"), null);
    const frame = document.querySelector("iframe#goldendata_form_yt8gjZ");
    assert.ok(frame, "联系页缺少金数据 iframe");
    assert.equal(frame.getAttribute("title")?.trim().length > 0, true);
    const src = new URL(frame.getAttribute("src"));
    assert.equal(src.origin, "https://b6p2zqjy.jsjform.com");
    assert.equal(src.pathname, "/f/yt8gjZ");
    assert.equal(src.searchParams.get("embedded"), "true");
    assert.equal(src.searchParams.get("inner_redirect"), "true");
    assert.equal(src.searchParams.get("background"), "white");
    assert.ok(["show", "hide"].includes(src.searchParams.get("banner")));
  });

  it("首页团队段落与关于页一样使用「全流程」", () => {
    const index = readPage("index.html");
    const about = readPage("about.html");
    const start = index.indexOf(">团队<");
    const end = index.indexOf('id="values"');
    const team = index.slice(start, end);
    assert.ok(start !== -1 && end > start, "首页缺少团队段落");
    assert.equal(team.includes("全链路"), false, team);
    assert.ok(team.includes("全流程的实战团队"));
    assert.ok(team.includes("客资全流程"));
    assert.ok(team.includes(">全流程<"));
    assert.ok(about.includes("跑通全流程的实战团队"));
    assert.ok(about.includes("客资全流程"));
  });

  it("电话链接与可见号码一致", () => {
    const numbers = new Set();
    for (const name of ["index.html", "contact.html"]) {
      for (const anchor of loadPage(name).querySelectorAll("a[href^='tel:']")) {
        const hrefDigits = anchor.getAttribute("href").replace(/^tel:/, "").replace(/\D/g, "");
        const textDigits = anchor.text.replace(/\D/g, "");
        assert.ok(hrefDigits.length >= 8, `${name} 的电话链接不完整`);
        assert.equal(textDigits, hrefDigits, `${name} 的电话文案与 href 不一致`);
        numbers.add(hrefDigits);
      }
    }
    assert.equal(numbers.size, 1, `各页电话号码不一致: ${[...numbers].join(", ")}`);
  });
});

describe("联系表单", () => {
  const FORM_PAGE = "https://b6p2zqjy.jsjform.com/f/yt8gjZ";

  it("用官方 iframe 嵌入金数据,并提供新窗口备用链接", () => {
    const html = readPage("contact.html");
    const document = loadPage("contact.html");
    const frame = document.querySelector("iframe#goldendata_form_yt8gjZ");
    const backup = document.querySelector("#formExternal");
    assert.equal(frame?.tagName, "IFRAME");
    assert.match(frame.getAttribute("class") || "", /form-frame/);
    assert.equal(backup?.text.trim(), "在新窗口打开表单");
    assert.equal(backup.getAttribute("href"), FORM_PAGE);
    assert.equal(backup.getAttribute("target"), "_blank");
    assert.match(backup.getAttribute("rel") || "", /\bnoopener\b/);
    assert.match(backup.getAttribute("rel") || "", /\bnoreferrer\b/);
    assert.equal(document.querySelector("form"), null);
    assert.doesNotMatch(html, /formFields|contactName|contactTel|contactTopic|contactNote|submitBtn|deliverContact|findContactEmail|buildContactMailto/);
    const source = scriptText(document);
    assert.match(source, /addEventListener\('message'/);
    assert.match(source, /heightChanged/);
    assert.match(source, /requestViewportInfo/);
    assert.match(source, /lockScroll/);
    assert.match(source, /https:\/\/b6p2zqjy\.jsjform\.com/);
    assert.match(source, /event\.origin !== formOrigin/);
    assert.match(source, /nextHeight > Number\(formFrame\.dataset\.appliedHeight\) \+ 2/);
  });

  it("文案说明会收到并尽快联系,不写具体时限,页脚注明金数据", () => {
    const html = readPage("contact.html");
    const document = loadPage("contact.html");
    const intro = document.querySelector("#formIntro").text;
    const footer = document.querySelector("footer").text;
    assert.match(intro, /提交后我们会收到并尽快联系/);
    assert.match(intro, /186 1120 6321/);
    assert.match(intro, /备用/);
    assert.match(footer, /咨询表单由金数据提供/);
    assert.match(footer, /提交后我们会收到并尽快联系/);
    assert.doesNotMatch(html, /已收到|尚未收到|还没有送出|不会自动送达|不会被本站接收|1\s*个工作日|24\s*小时|小时内|分钟内/);
  });
});

describe("无脚本时内容可见", () => {
  for (const name of listHtmlFiles()) {
    it(`${name} 只在 html.js 下隐藏 data-reveal`, () => {
      const html = readPage(name);
      const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
      assert.match(head, /document\.documentElement\.classList\.add\(["']js["']\)/);
      const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join("\n");
      let hideRules = 0;
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = match[1];
        const body = match[2];
        if (!selector.includes("[data-reveal]") || !/opacity\s*:\s*0/.test(body)) continue;
        hideRules += 1;
        assert.match(selector, /html\.js\s+\[data-reveal\]/, `${name} 在无脚本时仍会隐藏: ${selector.trim()}`);
      }
      assert.ok(hideRules >= 1, `${name} 缺少 data-reveal 的渐进增强规则`);
    });
  }
});

function walkReferences() {
  return visitReferences(ROOT, {
    onImage(name, image) {
      const alt = image.getAttribute("alt");
      assert.ok(alt && alt.trim(), `${name} 有图片缺少 alt`);
    },
    onInvalid(name, raw) {
      assert.fail(`${name} 含有无效链接: ${raw}`);
    },
    onTel(name, raw) {
      assert.match(raw, /^tel:\+?\d{8,15}$/, `${name} 的电话链接异常: ${raw}`);
    },
    onLocal(name, raw, local) {
      const target = path.join(ROOT, local.rel);
      assert.ok(existsSync(target), `${name} 死链: ${raw} -> ${local.rel}`);
      if (local.hash) {
        assert.ok(local.rel.endsWith(".html"), `${name} 的锚点不在 HTML 上: ${raw}`);
        assert.equal(idsFor(local.rel).get(local.hash), 1, `${name} 指向不存在或重复的锚点 ${local.rel}#${local.hash}`);
      }
    },
  });
}

describe("链接", () => {
  it("站内链接指向存在的文件和锚点，图片都有替代文本", () => {
    walkReferences();
  });

  it("页面内 id 不重复", () => {
    for (const name of listHtmlFiles()) {
      for (const [id, count] of idsFor(name)) {
        assert.equal(count, 1, `${name} 的 id="${id}" 出现 ${count} 次`);
      }
    }
  });

  it("外链清单与页面一致，且都是 https", () => {
    const external = walkReferences();
    const fonts = "https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@300;400;500;700&family=Noto+Serif+SC:wght@400;500;600&display=swap";
    const form = "https://b6p2zqjy.jsjform.com/f/yt8gjZ";
    const repo = "https://github.com/xingpengyue1-pixel/qianshi-methodology";
    assert.deepEqual([...external.entries()], [
      [fonts, "about.html"],
      [form, "contact.html"],
      [repo, "insights/asset-loop.html"],
    ]);
    for (const url of external.keys()) {
      const parsed = new URL(url);
      assert.equal(parsed.protocol, "https:");
      assert.ok(parsed.hostname);
    }
    for (const name of ["export-training.html", "trade-matching.html"]) {
      const sheets = loadPage(name).querySelectorAll("link[rel=stylesheet]").map((link) => link.getAttribute("href"));
      assert.deepEqual(sheets, [fonts], `${name} 的样式表不在离线外链清单里`);
    }
  });

  it("连接失败和 HTTP 错误都要报告，政府站点也不例外", () => {
    const tax = "https://fgk.chinatax.gov.cn/zcfgk/c100012/c5194804/content.html";
    const mof = "https://kjs.mof.gov.cn/zhengcefabu/201904/P020190409588122375265.pdf";
    const page = "fixture.html";
    const timeout = new Error("The operation was aborted due to timeout");
    timeout.name = "TimeoutError";
    const expectFailure = (pageName, url, error) => {
      assert.equal(reportExternalFailure(pageName, url, error), `${pageName} -> ${url}: ${error.message}`);
    };
    expectFailure(page, tax, new TypeError("fetch failed"));
    expectFailure(page, mof, new TypeError("fetch failed"));
    expectFailure(page, mof, timeout);
    expectFailure(page, tax, new Error("HTTP 404"));
    expectFailure(page, `${new URL(tax).origin}/no-such-page`, new Error("HTTP 404"));
    expectFailure(page, "https://fgk.chinatax.gov.invalid/content.html", new TypeError("fetch failed"));
    expectFailure("insights/index.html", "https://github.com/xingpengyue1-pixel/qianshi-methodology", new TypeError("fetch failed"));
  });

  it("默认检查不加载外链实请求", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    assert.equal(pkg.scripts.test, "node --test --test-reporter=spec tests/site.test.mjs");
    assert.equal(pkg.scripts["test:links"], "node --test --test-reporter=spec tests/external-links.test.mjs");
    assert.equal(pkg.scripts.test.includes("external-links"), false);
    const ci = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
    assert.match(ci, /\bnpm test\b/);
    assert.equal(ci.includes("test:links"), false);
    const checker = readFileSync(path.join(ROOT, "tests/references.mjs"), "utf8");
    const live = readFileSync(path.join(ROOT, "tests/external-links.test.mjs"), "utf8");
    assert.equal(checker.includes("MAINLAND_GOV_HOSTS"), false);
    assert.equal(live.includes("MAINLAND_GOV_HOSTS"), false);
    assert.match(live, /failures\.push\(reportExternalFailure/);
  });
});

function scriptText(document) {
  return document.querySelectorAll("script").map((script) => script.text).join("\n");
}
