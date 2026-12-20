import { Link, Outlet, useMatch, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { lazy, Suspense, useEffect, useState } from "react";
import { Layout as AntLayout, Dropdown, Button } from "antd";
import { EllipsisOutlined, GithubOutlined, MenuOutlined, MoonOutlined, SettingOutlined, SunOutlined } from "@ant-design/icons";
import { useSettingsStore } from "../stores/settings";
import { ensureLanguageLoaded, resolveSupported } from "../i18n";
import { ThemeToggle, toggleTheme } from "./ThemeToggle";
import { LanguageToggle } from "./LanguageToggle";
import { isRtlLang } from "../utils/lang";
import { isProviderConfigured } from "../utils/prompt";
import { getAdapter } from "../adapters/registry";

const { Header, Content } = AntLayout;
const compactMastheadQuery = "(max-width: 460px)";
const QuickModelDrawer = lazy(() => import("./QuickModelDrawer").then(m => ({ default: m.QuickModelDrawer })));

export interface WorkspaceOutletContext {
  historyOpen: boolean;
  closeHistory: () => void;
  openQuickModel: () => void;
}

interface NavLink {
  label: string;
  url: string;
}

function getLangPath(lng: string): string {
  if (lng === "zh") return "";
  if (lng === "zh-Hant") return "zh-Hant";
  return lng;
}

function getProjectLinks(lng: string): NavLink[] {
  const lp = getLangPath(lng);
  const lpLower = lp.toLowerCase();
  return [
    { label: "365", url: "https://365.aishort.top/" },
    { label: "AI Short", url: `https://www.aishort.top/${lp ? lp + "/" : ""}` },
    { label: "ToolsByAI", url: `https://tools.newzone.top/${lpLower || "zh"}` },
    { label: "IMGPrompt", url: `https://prompt.newzone.top/app/${lpLower || "zh"}` },
  ];
}

function getSupportLinks(lng: string): NavLink[] {
  const links: NavLink[] = [
    { label: "Discord", url: "https://discord.gg/PZTQfJ4GjX" },
    { label: "Telegram", url: "https://t.me/aishort_top" },
  ];
  if (lng === "zh" || lng === "zh-Hant") {
    links.push({ label: "QQ", url: "https://qm.qq.com/q/xBIoofc52w" });
  }
  return links;
}

function linksToItems(links: NavLink[]) {
  return links.map((l, i) => ({
    key: `${l.label}-${i}`,
    label: (
      <a href={l.url} target="_blank" rel="noopener noreferrer">
        {l.label}
      </a>
    ),
  }));
}

export function Layout() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { lang } = useParams<{ lang?: string }>();
  const savedLanguage = useSettingsStore((s) => s.language);
  const defaultProvider = useSettingsStore((s) => s.defaultProvider);
  const defaultModel = useSettingsStore((s) => s.defaultModel);
  const isConfigured = useSettingsStore(isProviderConfigured);
  const theme = useSettingsStore((s) => s.theme);
  const [compactMasthead, setCompactMasthead] = useState(() => window.matchMedia(compactMastheadQuery).matches);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Keep the drawer mounted for its closing animation after the first visit.
  const [quickModelOpen, setQuickModelOpen] = useState<boolean | null>(null);
  const workspace = useMatch(lang ? "/:lang/chat/:id?" : "/chat/:id?");
  const settings = useMatch(lang ? "/:lang/settings" : "/settings");
  const prefix = lang ? `/${lang}` : "";

  useEffect(() => {
    const query = window.matchMedia(compactMastheadQuery);
    const sync = () => setCompactMasthead(query.matches);
    query.addEventListener("change", sync);
    sync();
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const supported = i18n.options.supportedLngs || [];
    if (lang && (lang === "cimode" || !supported.includes(lang))) {
      navigate("/chat", { replace: true });
      return;
    }

    const persist = useSettingsStore.persist;
    let active = true;
    const syncLanguage = async () => {
      const saved = useSettingsStore.getState().language;
      const resolved = typeof saved === "string" ? resolveSupported(saved) : "en";
      const target = lang ?? (resolved !== "cimode" && supported.includes(resolved) ? resolved : "en");
      await ensureLanguageLoaded(target);
      if (!active || useSettingsStore.getState().language !== saved) return;
      if (lang && saved !== lang && persist.hasHydrated()) useSettingsStore.getState().setLanguage(lang);
      if (i18n.language !== target) void i18n.changeLanguage(target);
    };
    // A deep link must wait for IndexedDB before persisting its language.
    // Otherwise the write could replace the saved settings with defaults.
    const unsubscribe = persist.hasHydrated() ? undefined : persist.onFinishHydration(syncLanguage);
    void syncLanguage();
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [lang, savedLanguage, i18n, navigate]);

  useEffect(() => {
    const lng = i18n.language;
    document.documentElement.lang = lng;
    document.documentElement.dir = isRtlLang(lng) ? "rtl" : "ltr";
    const meta: Record<string, { title: string; desc: string }> = {
      en: {
        title: "Legend Talk — AI Roundtable with History's Greatest Thinkers",
        desc: "AI roundtable with 160+ historical and contemporary thinkers. Pick 2-10 figures, ask a question, watch them debate. 18 languages supported.",
      },
      zh: { title: "Legend Talk — 与最伟大的思想家 AI 圆桌讨论", desc: "160+ 位历史和当代思想家围绕你的问题展开多轮辩论。支持 18 种语言。" },
      "zh-Hant": { title: "Legend Talk — 與最偉大的思想家 AI 圓桌討論", desc: "160+ 位歷史和當代思想家圍繞你的問題展開多輪辯論。支持 18 種語言。" },
      ja: { title: "Legend Talk — 歴史上の偉大な思想家とAI円卓討論", desc: "160人以上の歴史的・現代の思想家があなたの問題を多角的に議論。18言語対応。" },
      ko: { title: "Legend Talk — 위대한 사상가들과 AI 원탁 토론", desc: "160명 이상의 역사적·현대 사상가가 당신의 질문을 놓고 다각도로 토론합니다. 18개 언어 지원." },
      es: { title: "Legend Talk — Mesa redonda de IA con los grandes pensadores", desc: "Más de 160 pensadores históricos y contemporáneos debaten tus preguntas en múltiples rondas. 18 idiomas." },
      pt: { title: "Legend Talk — Mesa redonda de IA com os grandes pensadores", desc: "Mais de 160 pensadores históricos e contemporâneos debatem suas questões em várias rodadas. 18 idiomas." },
      fr: { title: "Legend Talk — Table ronde IA avec les plus grands penseurs", desc: "Plus de 160 penseurs historiques et contemporains débattent de vos questions en plusieurs tours. 18 langues." },
      de: {
        title: "Legend Talk — KI-Rundtisch mit den größten Denkern der Geschichte",
        desc: "Über 160 historische und zeitgenössische Denker diskutieren Ihre Fragen in mehreren Runden. 18 Sprachen.",
      },
      it: { title: "Legend Talk — Tavola rotonda IA con i più grandi pensatori", desc: "Oltre 160 pensatori storici e contemporanei discutono le tue domande in più turni. 18 lingue." },
      ru: { title: "Legend Talk — ИИ-дискуссия с величайшими мыслителями истории", desc: "Более 160 исторических и современных мыслителей обсуждают ваши вопросы в нескольких раундах. 18 языков." },
      ar: { title: "Legend Talk — طاولة مستديرة بالذكاء الاصطناعي مع أعظم المفكرين", desc: "أكثر من 160 مفكراً تاريخياً ومعاصراً يناقشون أسئلتك في جولات متعددة. 18 لغة." },
      tr: { title: "Legend Talk — Tarihin en büyük düşünürleriyle yapay zeka yuvarlak masası", desc: "160'tan fazla tarihi ve çağdaş düşünür sorularınızı birçok turda tartışır. 18 dil." },
      hi: { title: "Legend Talk — इतिहास के महानतम विचारकों के साथ AI गोलमेज", desc: "160+ ऐतिहासिक और समकालीन विचारक आपके सवालों पर कई दौर में बहस करते हैं। 18 भाषाएँ।" },
      id: {
        title: "Legend Talk — Meja bundar AI dengan pemikir terbesar dalam sejarah",
        desc: "Lebih dari 160 pemikir historis dan kontemporer mendebatkan pertanyaan Anda dalam beberapa ronde. 18 bahasa.",
      },
      vi: { title: "Legend Talk — Bàn tròn AI với những nhà tư tưởng vĩ đại nhất", desc: "Hơn 160 nhà tư tưởng lịch sử và đương đại tranh luận câu hỏi của bạn qua nhiều vòng. 18 ngôn ngữ." },
      th: { title: "Legend Talk — โต๊ะกลม AI กับนักคิดที่ยิ่งใหญ่ที่สุดในประวัติศาสตร์", desc: "นักคิดกว่า 160 คนจากอดีตและปัจจุบันถกเถียงคำถามของคุณหลายรอบ รองรับ 18 ภาษา" },
      bn: { title: "Legend Talk — ইতিহাসের সেরা চিন্তাবিদদের সাথে AI গোলটেবিল", desc: "160+ ঐতিহাসিক ও সমসাময়িক চিন্তাবিদ আপনার প্রশ্ন নিয়ে বহু রাউন্ডে বিতর্ক করেন। 18টি ভাষা।" },
    };
    const m = meta[lng];
    document.title = m?.title || "Legend Talk — AI Roundtable with History's Greatest Thinkers";
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl)
      descEl.setAttribute("content", m?.desc || "AI roundtable with 160+ historical and contemporary thinkers. Pick 2-10 figures, ask a question, watch them debate. 18 languages supported.");
  }, [i18n.language]);

  const menuPlacement = isRtlLang(i18n.language) ? "bottomLeft" : "bottomRight";
  const openSettings = () => {
    if (!settings) navigate(prefix + "/settings");
  };
  const otherLinks = [
    ...(compactMasthead ? [
      {
        key: "theme",
        icon: theme === "light" ? <MoonOutlined /> : <SunOutlined />,
        label: t("nav.toggleTheme"),
        onClick: toggleTheme,
      },
      { key: "settings", icon: <SettingOutlined />, label: t("nav.settings"), onClick: openSettings },
      { type: "divider" as const },
    ] : []),
    { key: "projects", type: "group" as const, label: t("nav.more"), children: linksToItems(getProjectLinks(i18n.language)) },
    { key: "support", type: "group" as const, label: t("nav.support"), children: linksToItems(getSupportLinks(i18n.language)) },
  ];
  const outletContext: WorkspaceOutletContext = {
    historyOpen,
    closeHistory: () => setHistoryOpen(false),
    openQuickModel: () => setQuickModelOpen(true),
  };

  const adapter = getAdapter(defaultProvider);
  const activeModelId = defaultModel || adapter?.defaultModel || adapter?.models[0]?.id || "";
  const activeModelName = adapter?.models.find((m) => m.id === activeModelId)?.name || activeModelId;
  const providerLabel = adapter?.name || defaultProvider;
  const modelPillText = isConfigured
    ? (activeModelName ? `${providerLabel} · ${activeModelName}` : providerLabel)
    : t("chat.noApiKey");

  return (
    <AntLayout
      style={{
        height: "100dvh",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}>
      <Header className="lt-masthead">
        <div className="lt-masthead-start">
          {workspace && (
            <span className="lt-mobile-history">
              <Button
                type="text"
                icon={<MenuOutlined />}
                aria-haspopup="dialog"
                aria-expanded={historyOpen}
                aria-label={t("nav.history")}
                title={t("nav.history")}
                onClick={() => setHistoryOpen(true)}
              />
            </span>
          )}
          <Link to={`${prefix}/chat`} className="lt-brand" aria-label={`Legend Talk · ${t("common.goHome")}`}>
            Legend <span className="lt-brand-talk">Talk</span>
          </Link>
        </div>
        <div className="lt-masthead-tools">
          <button
            type="button"
            className="lt-model-pill"
            data-configured={isConfigured}
            onClick={outletContext.openQuickModel}
            aria-haspopup="dialog"
            aria-expanded={quickModelOpen === true}
            aria-label={`${t("settings.quickSetup")}: ${modelPillText}`}
            title={modelPillText}
          >
            <span className="lt-model-dot" aria-hidden="true" />
            <span className="lt-model-pill-text">{modelPillText}</span>
          </button>
          <div className="lt-masthead-actions">
            <LanguageToggle />
            {!compactMasthead && <>
              <ThemeToggle />
              <Button
                type="text"
                className={settings ? "lt-current-tool" : undefined}
                onClick={openSettings}
                aria-current={settings ? "page" : undefined}
                icon={<SettingOutlined />}
                aria-label={t("nav.settings")}
                title={t("nav.settings")}
              />
            </>}
            <Button
              type="text"
              icon={<GithubOutlined aria-hidden="true" />}
              href="https://github.com/rockbenben/legend-talk"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
              title="GitHub"
            />
            <Dropdown menu={{ items: otherLinks }} placement={menuPlacement} trigger={["click"]}>
              <Button type="text" icon={<EllipsisOutlined />} aria-label={t("nav.more")} title={t("nav.more")} />
            </Dropdown>
          </div>
        </div>
      </Header>
      <Content className="lt-layout-content">
        <Outlet context={outletContext} />
      </Content>
      {quickModelOpen !== null && (
        <Suspense fallback={null}>
          <QuickModelDrawer open={quickModelOpen} onClose={() => setQuickModelOpen(false)} />
        </Suspense>
      )}
    </AntLayout>
  );
}
