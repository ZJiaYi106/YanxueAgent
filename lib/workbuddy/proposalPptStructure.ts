import { PageLayoutMode, Project } from "@/types/project";
import { wantsSceneOnlyPhotography } from "./slideEditUtils";
import { MaterializedReferencePack } from "@/lib/rag/referenceExtractor";
import { NATURAL_COPYWRITING_RULES } from "@/lib/agent/prompts/copywriting";

/**
 * 后台写死的《研学方案 PPT》默认四段式核心结构 + 纪实摄影多图画报规范：
 * 1. 首页封面（第 1 页 · 全出血实拍大片）
 * 2. 课程背景与行程总览（紧跟封面 · 暖纸白底 + 多图拼贴）
 * 3. 具体安排（绝对核心主体：多日按天讲 / 一日按小时或活动站点讲 · 每页 2~3 张真实纪实实拍图轮换 3 大经典拼贴版式）
 * 4. 总结与收尾（研学收获、安全与费用概要、封底致谢）
 *
 * 视觉与配色底层规则（除非用户在对话框明确提出更改，否则后台严格锁死！）：
 * - 图片风格：100% 真实单反纪实摄影风（严禁漫画/卡通/动漫/水粉插画风！）
 * - 页面构图：一页多图（每页 2~3 张实拍图，轮换「左2竖拼 / 横排3图 / 上1下2拼贴」），拒绝单一左图右文重复！
 * - 色彩体系：所有内页统一暖纸白底色（#F8F5F0）+ 暖炭黑字（#1F1E1C）+ 1 组统一主辅强调色，严禁内页一会儿深蓝一会儿纯黑冲突！
 */
export const DEFAULT_PROPOSAL_PPT_RULE_SUMMARY =
  "首页封面 → 课程背景与行程总览 → 具体安排（一页 2~3 张真实纪实实拍图，轮换左2竖拼 / 横排3图 / 上1下2拼贴）→ 总结与收尾；内页统一暖纸白底色与单一主题配色，拒绝漫画风与深浅底色冲突";

export type PptLayoutArchetype =
  | "hero_fullbleed"
  | "split_2_vertical"
  | "strip_3_horizontal"
  | "collage_1_top_2_bottom";

export interface LockedPptPaletteSpec {
  themeLabel: string;
  interiorBg: string;
  cardSurface: string;
  hairlineBorder: string;
  inkPrimary: string;
  inkSecondary: string;
  accentPrimary: string;
  accentSecondary: string;
  coverOverlay: string;
}

/**
 * 严格锁定的全套 PPT 统一配色规范（内页绝不乱跳深蓝/纯黑底色！）
 */
export function resolveLockedPptPalette(theme: string): LockedPptPaletteSpec {
  if (/(红色|党建|国防|历史|传统|文化|非遗|综合)/.test(theme)) {
    return {
      themeLabel: "暖纸白 × 砖红金（纪实研学标准版）",
      interiorBg: "#F8F5F0",
      cardSurface: "#FFFFFF",
      hairlineBorder: "#E7E0D6",
      inkPrimary: "#1F1E1C",
      inkSecondary: "#57534E",
      accentPrimary: "#9E2A2B",
      accentSecondary: "#C88A2E",
      coverOverlay: "#2A1210",
    };
  }
  if (/(自然|生态|地理|农耕|劳动)/.test(theme)) {
    return {
      themeLabel: "暖纸白 × 松柏绿金（自然纪实标准版）",
      interiorBg: "#F8F5F0",
      cardSurface: "#FFFFFF",
      hairlineBorder: "#E5E2DA",
      inkPrimary: "#1F1E1C",
      inkSecondary: "#57534E",
      accentPrimary: "#1F5E4B",
      accentSecondary: "#C88A2E",
      coverOverlay: "#102820",
    };
  }
  if (/(科技|创新|航空|航天|人工智能|科学)/.test(theme)) {
    return {
      themeLabel: "暖纸白 × 沉稳青蓝金（科创纪实标准版）",
      interiorBg: "#F8F5F0",
      cardSurface: "#FFFFFF",
      hairlineBorder: "#E5E3DD",
      inkPrimary: "#1F1E1C",
      inkSecondary: "#57534E",
      accentPrimary: "#1D4E7A",
      accentSecondary: "#C88A2E",
      coverOverlay: "#132234",
    };
  }
  return {
    themeLabel: "暖纸白 × 砖红金（纪实研学标准版）",
    interiorBg: "#F8F5F0",
    cardSurface: "#FFFFFF",
    hairlineBorder: "#E7E0D6",
    inkPrimary: "#1F1E1C",
    inkSecondary: "#57534E",
    accentPrimary: "#9E2A2B",
    accentSecondary: "#C88A2E",
    coverOverlay: "#2A1210",
  };
}

export function isProposalPptMode(params: {
  target: string;
  formats: string[];
  layoutMode: PageLayoutMode;
}): boolean {
  const { target, formats, layoutMode } = params;
  if (target !== "proposal" && target !== "all") return false;
  return (
    formats.includes("pptx") ||
    (formats.includes("pdf") && layoutMode === "landscape_16_9")
  );
}

export function getActiveProposalStructureOverride(project: Project): string {
  return (project.exportPreferences?.proposalStructureOverride || "").trim();
}

export interface SlidePhotoSlotSpec {
  slot: string;
  photoRole: string;
  label: string;
  size: "1536x1024" | "1024x1536" | "1024x1024";
  sceneBrief: string;
}

export interface ProposalPptSlidePlanItem {
  slideNo: number;
  slot: string;
  phase: "cover" | "background" | "schedule" | "closing";
  layoutArchetype: PptLayoutArchetype;
  pageRole: string;
  label: string;
  layoutHint: string;
  size: "1536x1024" | "1024x1536" | "1024x1024";
  sceneBrief: string;
  photos: SlidePhotoSlotSpec[];
}

function makeSlideItem(params: {
  slideNo: number;
  slot: string;
  phase: "cover" | "background" | "schedule" | "closing";
  layoutArchetype: PptLayoutArchetype;
  pageRole: string;
  label: string;
  layoutHint: string;
  photos: SlidePhotoSlotSpec[];
}): ProposalPptSlidePlanItem {
  const first = params.photos[0];
  return {
    ...params,
    size: first?.size || "1536x1024",
    sceneBrief: first?.sceneBrief || "",
  };
}

/**
 * 根据项目天数（1天 vs 多天）和真实行程数据，生成严格契合标杆成品的「纪实实拍 × 一页多图拼贴」每页规划：
 * - 封面 / 封底：1 张全出血真实单反摄影大片
 * - 所有内页：统一暖纸白底色 (#F8F5F0)，轮换「左2竖拼」「横排3图」「左文右1+2拼贴」三大真实杂志版式，每页配 2~3 张互不重复的纪实实拍图！
 */
export function buildLockedProposalPptSlidePlan(params: {
  project: Project;
  layoutMode: PageLayoutMode;
  targetPageCount?: number;
}): ProposalPptSlidePlanItem[] {
  const { project, layoutMode, targetPageCount = 0 } = params;
  const f = project.form;
  const dest = f.destination || "研学目的地";
  const theme = f.courseTheme === "其它" ? f.customTheme || "综合实践" : f.courseTheme || "研学实践";
  const gradeStr = f.grades.join("、") || "中小学生";
  const checkedDays = project.plan?.itinerary.filter((d) => d.checked) || [];
  const days = Math.max(1, f.days || checkedDays.length || 1);
  const isLandscape = layoutMode === "landscape_16_9";
  const heroSize: "1536x1024" | "1024x1536" = isLandscape ? "1536x1024" : "1024x1536";
  const directivesJoined = [
    ...(project.userDirectives || []),
    project.exportPreferences?.proposalStructureOverride || "",
  ].join(" ");
  const sceneOnlyPoster = wantsSceneOnlyPhotography(directivesJoined);

  const items: ProposalPptSlidePlanItem[] = [];

  // ==================== P01：全出血真实摄影封面 ====================
  items.push(
    makeSlideItem({
      slideNo: 1,
      slot: "ppt_01_cover",
      phase: "cover",
      layoutArchetype: "hero_fullbleed",
      pageRole: "P01 · 首页封面（全出血纪实摄影大片）",
      label: `${dest}「${theme}」纪实实拍封面大片`,
      layoutHint: "全出血纪实摄影大片铺满画幅 + 左侧克制深色渐变护眼遮罩 + 主副标题与学校/日期标签",
      photos: [
        {
          slot: "ppt_01_cover",
          photoRole: "封面全出血主图",
          label: `${dest}「${theme}」实拍主视觉`,
          size: heroSize,
          sceneBrief: sceneOnlyPoster
            ? `Wide-angle architectural real-world photograph of a modern futuristic "${theme}" science exhibition hall and iconic glass innovation landmark in ${dest}, luminous blue architectural lighting, clean darker breathing space on the left for title overlay, ABSOLUTELY NO people, NO students`
            : `Wide-angle architectural real-world photograph of a modern "${theme}" educational & science landmark venue in ${dest} bathed in crisp natural daylight, realistic architectural depth and inspiring atmosphere, clean darker breathing space on the left for title overlay, NO crowd`,
        },
      ],
    })
  );

  // ==================== P02：课程背景与行程总览（左 2 竖拼 + 右文案） ====================
  items.push(
    makeSlideItem({
      slideNo: 2,
      slot: "ppt_02_background",
      phase: "background",
      layoutArchetype: "split_2_vertical",
      pageRole: "P02 · 课程背景与行程总览（左2竖拼 + 右侧极简要点）",
      label: "课程背景与出行启程实拍双图",
      layoutHint:
        "【标杆版式A·左2竖拼】左 55% 上下无缝拼贴 2 张真实实拍图（零白边或细间距），右 45% 暖纸白底 #F8F5F0：顶部短色条 + 时间/主题眉标 + 粗体主标题 + 3 条带圆点的简明核心主线与时间总览（禁止黑色大框！）",
      photos: [
        {
          slot: "ppt_02_bg_a",
          photoRole: "左侧上图",
          label: "集合出发与行前安全交底实拍",
          size: "1536x1024",
          sceneBrief: `Candid documentary photograph of Chinese ${gradeStr} students in neat school uniforms lined up cleanly at a school courtyard before boarding a study-tour coach, smiling teachers checking attendance clipboards, natural morning daylight`,
        },
        {
          slot: "ppt_02_bg_b",
          photoRole: "左侧下图",
          label: `${dest}${theme}现场导览开启实拍`,
          size: "1536x1024",
          sceneBrief: `Authentic photojournalistic shot of a study-tour instructor speaking warmly with attentive Chinese ${gradeStr} students holding notebooks inside a bright contemporary exhibition hall related to "${theme}", real candid expressions, natural ambient lighting`,
        },
      ],
    })
  );

  // ==================== 阶段三：具体安排（一页 2~3 张真实实拍图，3 大版式轮换！） ====================
  if (days === 1) {
    const d1 = checkedDays[0];
    const morningDesc = d1?.morning || `上午主题展区参观与探究`;
    const afternoonDesc = d1?.afternoon || `下午互动主题演讲与交流`;

    // P03：横排 3 图（对标左图右上「微课堂 + 精神谱系」）
    items.push(
      makeSlideItem({
        slideNo: 3,
        slot: "ppt_03_morning_visit",
        phase: "schedule",
        layoutArchetype: "strip_3_horizontal",
        pageRole: "P03 · 上午展区参观与导览（横排3图 + 底部双栏）",
        label: `上午展区参观实拍三联图（${morningDesc.slice(0, 16)}）`,
        layoutHint:
          "【标杆版式B·横排3图】暖纸白底 #F8F5F0；顶部短横线眉标 + 粗体主标题；中部并列 3 张等宽真实实拍图（统一高度、圆角或直角清爽对齐）；底部 2 栏分列说明（每栏顶部 2px 细强调色横线 + 加粗小标题 + 2 行精炼说明，禁止黑底卡片！）",
        photos: [
          {
            slot: "ppt_03_visit_a",
            photoRole: "横排左图",
            label: "讲解员现场导览实拍",
            size: "1536x1024",
            sceneBrief: `Candid documentary photo of a Chinese museum docent explaining an interactive "${theme}" exhibit to a small group of attentive Chinese ${gradeStr} students in school uniforms, natural exhibition hall lighting, authentic DSLR photography`,
          },
          {
            slot: "ppt_03_visit_b",
            photoRole: "横排中图",
            label: "小组近距离观察展项实拍",
            size: "1536x1024",
            sceneBrief: `Real photojournalistic photograph of Chinese ${gradeStr} students leaning forward curiously observing a physical science and "${theme}" demonstration model inside an exhibition gallery, realistic candid body language, sharp natural focus`,
          },
          {
            slot: "ppt_03_visit_c",
            photoRole: "横排右图",
            label: "学生认真记录观察任务单实拍",
            size: "1536x1024",
            sceneBrief: `Authentic candid photograph of Chinese ${gradeStr} students writing notes in study handbooks while standing near exhibition displays in a bright modern science hall, real natural lighting, documentary photography`,
          },
        ],
      })
    );

    // P04：左文右 1+2 拼贴（对标左图右下「竹编 50 分钟」）
    items.push(
      makeSlideItem({
        slideNo: 4,
        slot: "ppt_04_hands_on",
        phase: "schedule",
        layoutArchetype: "collage_1_top_2_bottom",
        pageRole: "P04 · 动手实践 / 科技手工工坊（左步骤 + 右上1下2三图拼贴）",
        label: "动手做科技手工实拍三图拼贴",
        layoutHint:
          "【标杆版式C·左文右1+2三图】暖纸白底 #F8F5F0；左 40% 顶部短色条 + 时间段 + 大号粗体主标题 + 01/02/03 极简编号步骤（浅细分割线，零黑框）；右 60% 上方 1 张横向实拍大图 + 下方 2 张并列方图，展示动手过程与作品展示！",
        photos: [
          {
            slot: "ppt_04_craft_top",
            photoRole: "右侧上方宽图",
            label: "动手实践课堂全组专注操作实拍",
            size: "1536x1024",
            sceneBrief: `Authentic documentary wide photograph of Chinese ${gradeStr} students seated around wooden classroom tables assembling hands-on "${theme}" DIY science craft kits together with guidance from an instructor, bright natural daylight classroom`,
          },
          {
            slot: "ppt_04_craft_bl",
            photoRole: "右侧左下特写图",
            label: "精细动手拼装特写实拍",
            size: "1024x1024",
            sceneBrief: `Candid close-up documentary photograph of Chinese primary school student hands carefully assembling small mechanical and electronic science craft parts on a classroom desk, natural window light, realistic depth of field`,
          },
          {
            slot: "ppt_04_craft_br",
            photoRole: "右侧右下成果图",
            label: "学生自豪举起手作成果合影实拍",
            size: "1024x1024",
            sceneBrief: `Warm candid documentary portrait of two smiling Chinese ${gradeStr} students in school uniforms proudly holding up their finished handmade "${theme}" science craft models toward the camera inside a bright workshop room`,
          },
        ],
      })
    );

    // P05：左 2 竖拼（对标左图左上「见面会」）— 午间用餐与休整
    items.push(
      makeSlideItem({
        slideNo: 5,
        slot: "ppt_05_lunch_rest",
        phase: "schedule",
        layoutArchetype: "split_2_vertical",
        pageRole: "P05 · 午间营养用餐与休整（左2竖拼 + 右侧保障要点）",
        label: "午间有序分餐与休整实拍双图",
        layoutHint:
          "【标杆版式A·左2竖拼】左 55% 上下 2 张真实实拍图（营养分餐场景 + 午间安静休整与老师巡视），右 45% 暖纸白底 #F8F5F0：顶部短色条 + 精确午间时间 + 大标题 + 3 条彩色圆点要点（营养配餐/过敏核对/安静补水休整）",
        photos: [
          {
            slot: "ppt_05_lunch_a",
            photoRole: "左侧上图",
            label: "学生营养午餐有序就餐实拍",
            size: "1536x1024",
            sceneBrief: `Candid documentary photograph of Chinese ${gradeStr} students in school uniforms eating tidy nutritious boxed student lunches together in a clean bright dining hall, teachers supervising warmly, natural daylight`,
          },
          {
            slot: "ppt_05_lunch_b",
            photoRole: "左侧下图",
            label: "午间补水休整与轻松交流实拍",
            size: "1536x1024",
            sceneBrief: `Real photojournalistic shot of Chinese ${gradeStr} students drinking water from reusable bottles, resting calmly and chatting happily with their teacher in a tidy sunlit indoor rest lounge during midday break`,
          },
        ],
      })
    );

    // P06：横排 3 图（对标左图右上+左下）— 下午科学家演讲与合影
    items.push(
      makeSlideItem({
        slideNo: 6,
        slot: "ppt_06_afternoon_keynote",
        phase: "schedule",
        layoutArchetype: "strip_3_horizontal",
        pageRole: "P06 · 下午主题演讲与合影留念（横排3图 + 底部双栏）",
        label: `下午核心活动实拍三联图（${afternoonDesc.slice(0, 16)}）`,
        layoutHint:
          "【标杆版式B·横排3图】暖纸白底 #F8F5F0；顶部短横线眉标 + 粗体主标题；中部横排 3 张等宽实拍图（专家讲台科普演讲 / 学生台下专注聆听举手提问 / 演讲后欢快大合影）；底部 2 栏配顶部细强调色横线说明环节亮点与收获！",
        photos: [
          {
            slot: "ppt_06_talk_a",
            photoRole: "横排左图",
            label: "科普专家台上生动讲解实拍",
            size: "1536x1024",
            sceneBrief: `Candid documentary photograph of a friendly senior Chinese scientist speaking passionately with a handheld microphone on a lecture hall stage in front of a clean projection screen, realistic auditorium lighting`,
          },
          {
            slot: "ppt_06_talk_b",
            photoRole: "横排中图",
            label: "学生举手互动提问实拍",
            size: "1536x1024",
            sceneBrief: `Authentic photojournalistic shot of a young Chinese ${gradeStr} student holding a microphone asking a question eagerly while seated among classmates in red scarves in a bright auditorium, realistic candid expressions`,
          },
          {
            slot: "ppt_06_talk_c",
            photoRole: "横排右图",
            label: "师生与专家合影留念实拍",
            size: "1536x1024",
            sceneBrief: `Joyful candid group documentary photograph of Chinese ${gradeStr} students and teachers smiling and waving together in an auditorium after a science keynote lecture, authentic real-world lighting`,
          },
        ],
      })
    );

    // P07：左文右 1+2 拼贴 — 安全护航、双师带队与有序返程
    items.push(
      makeSlideItem({
        slideNo: 7,
        slot: "ppt_07_safety_return",
        phase: "closing",
        layoutArchetype: "collage_1_top_2_bottom",
        pageRole: "P07 · 安全护航与有序返程交接（左要点 + 右上1下2三图拼贴）",
        label: "全程安全点名与返程交接实拍三图",
        layoutHint:
          "【标杆版式C·左文右1+2三图】暖纸白底 #F8F5F0；左 40% 顶部短色条 + 返程与安全眉标 + 主标题 + 01/02/03 编号说明（行车安全/双师点名/家长签认与透明预算概要）；右 60% 上 1 张宽图 + 下 2 张方图展示真实安全护航细节！",
        photos: [
          {
            slot: "ppt_07_safe_top",
            photoRole: "右侧上方宽图",
            label: "大巴乘车安全检查与双师点名实拍",
            size: "1536x1024",
            sceneBrief: `Candid documentary photograph of Chinese teachers and study-tour mentors guiding ${gradeStr} students orderly onto a clean modern tour bus, checking seatbelts and counting attendance, crisp afternoon outdoor light`,
          },
          {
            slot: "ppt_07_safe_bl",
            photoRole: "右侧左下实拍",
            label: "医护应急包与安全巡视实拍",
            size: "1024x1024",
            sceneBrief: `Realistic documentary photograph of a dedicated safety coordinator and medical staff member checking a tidy first-aid kit and walkie-talkie beside a student group during a school field trip, natural candid lighting`,
          },
          {
            slot: "ppt_07_safe_br",
            photoRole: "右侧右下实拍",
            label: "平安返校家长接领实拍",
            size: "1024x1024",
            sceneBrief: `Warm candid documentary photograph of happy Chinese primary students walking out with their handmade crafts greeting smiling parents and teachers at the school gate in late afternoon sunlight`,
          },
        ],
      })
    );
  } else {
    // 多日研学：每天轮换 3 大标杆多图版式（总图数控制在 16~20 张以内，确保快且稳！）
    const archetypes: PptLayoutArchetype[] = [
      "strip_3_horizontal",
      "collage_1_top_2_bottom",
      "split_2_vertical",
    ];
    for (let d = 1; d <= days; d++) {
      const dayItem = checkedDays[d - 1];
      const dayDate = dayItem?.date || `Day ${d}`;
      const dayTheme = dayItem?.theme || `第 ${d} 天研学实践`;
      const morningText = dayItem?.morning || `上午主题考察探究`;
      const afternoonText = dayItem?.afternoon || `下午互动实践工坊`;
      const arch = archetypes[(d - 1) % archetypes.length];
      // 若天数 >= 4，每天配 2 张图防止总图数过高；1~3 天则按版式配 2~3 张图
      const effectiveArch: PptLayoutArchetype =
        days >= 4 && arch !== "split_2_vertical" ? "split_2_vertical" : arch;

      const photos: SlidePhotoSlotSpec[] =
        effectiveArch === "strip_3_horizontal"
          ? [
              {
                slot: `ppt_day${d}_a`,
                photoRole: "横排左图",
                label: `Day ${d} 上午导览实拍`,
                size: "1536x1024",
                sceneBrief: `Candid documentary photograph for Day ${d} morning of a Chinese ${gradeStr} study tour in ${dest} ("${theme}"): ${morningText.slice(0, 60)}, students listening to a guide in natural light`,
              },
              {
                slot: `ppt_day${d}_b`,
                photoRole: "横排中图",
                label: `Day ${d} 现场观察探究实拍`,
                size: "1536x1024",
                sceneBrief: `Real photojournalistic shot for Day ${d} of Chinese ${gradeStr} students actively observing exhibits and taking field notes in ${dest} ("${theme}"), authentic candid expressions`,
              },
              {
                slot: `ppt_day${d}_c`,
                photoRole: "横排右图",
                label: `Day ${d} 下午互动实践实拍`,
                size: "1536x1024",
                sceneBrief: `Candid documentary photograph for Day ${d} afternoon in ${dest} ("${theme}"): ${afternoonText.slice(0, 60)}, students collaborating enthusiastically in natural daylight`,
              },
            ]
          : effectiveArch === "collage_1_top_2_bottom"
          ? [
              {
                slot: `ppt_day${d}_a`,
                photoRole: "右侧上方宽图",
                label: `Day ${d} 核心实践全景实拍`,
                size: "1536x1024",
                sceneBrief: `Wide candid documentary photograph for Day ${d} of Chinese ${gradeStr} students immersed in "${theme}" field learning in ${dest}: ${morningText.slice(0, 60)}, natural authentic lighting`,
              },
              {
                slot: `ppt_day${d}_b`,
                photoRole: "右侧左下实拍",
                label: `Day ${d} 动手实操特写实拍`,
                size: "1024x1024",
                sceneBrief: `Close-up candid documentary photo of Chinese ${gradeStr} students doing hands-on practice and experiments for "${theme}": ${afternoonText.slice(0, 50)}, natural daylight`,
              },
              {
                slot: `ppt_day${d}_c`,
                photoRole: "右侧右下实拍",
                label: `Day ${d} 小组展示交流实拍`,
                size: "1024x1024",
                sceneBrief: `Candid documentary portrait of smiling Chinese ${gradeStr} students sharing their study-tour field notes and handmade work together with their mentor in ${dest}`,
              },
            ]
          : [
              {
                slot: `ppt_day${d}_a`,
                photoRole: "左侧上图",
                label: `Day ${d} 上午行程实拍`,
                size: "1536x1024",
                sceneBrief: `Candid documentary photograph for Day ${d} morning of Chinese ${gradeStr} students in ${dest} ("${theme}"): ${morningText.slice(0, 60)}, realistic natural light`,
              },
              {
                slot: `ppt_day${d}_b`,
                photoRole: "左侧下图",
                label: `Day ${d} 下午体验实拍`,
                size: "1536x1024",
                sceneBrief: `Candid documentary photograph for Day ${d} afternoon of Chinese ${gradeStr} students in ${dest} ("${theme}"): ${afternoonText.slice(0, 60)}, authentic reportage style`,
              },
            ];

      items.push(
        makeSlideItem({
          slideNo: items.length + 1,
          slot: `ppt_day${d}`,
          phase: "schedule",
          layoutArchetype: effectiveArch,
          pageRole: `Day ${d}（${dayDate}）· ${dayTheme.slice(0, 16)}（${
            effectiveArch === "strip_3_horizontal"
              ? "横排3图"
              : effectiveArch === "collage_1_top_2_bottom"
              ? "左文右1+2拼贴"
              : "左2竖拼"
          }）`,
          label: `Day ${d} 纪实实拍组图`,
          layoutHint:
            effectiveArch === "strip_3_horizontal"
              ? "【标杆版式B·横排3图】暖纸白底 #F8F5F0 + 顶部短横线与主标题 + 中部 3 张等宽实拍图 + 底部双栏分时段说明"
              : effectiveArch === "collage_1_top_2_bottom"
              ? "【标杆版式C·左文右1+2三图】暖纸白底 #F8F5F0 + 左 40% 编号分时段安排 + 右 60% 上 1 宽图 + 下 2 方图"
              : "【标杆版式A·左2竖拼】暖纸白底 #F8F5F0 + 左 55% 上下 2 张实拍图 + 右 45% 分时段精炼要点",
          photos,
        })
      );
    }

    // 多日研学安全保障与费用概要页
    items.push(
      makeSlideItem({
        slideNo: items.length + 1,
        slot: "ppt_closing_service",
        phase: "closing",
        layoutArchetype: "split_2_vertical",
        pageRole: "安全保障与费用概要页（左2竖拼 + 右侧透明清单）",
        label: "食宿行安全保障实拍双图",
        layoutHint:
          "【标杆版式A·左2竖拼】暖纸白底 #F8F5F0；左 55% 上下 2 张实拍图（安全乘车/营养就餐），右 45% 精炼呈现师生配比、安全保障与透明预算总额（无银行账号长表、无黑底框！）",
        photos: [
          {
            slot: "ppt_closing_srv_a",
            photoRole: "左侧上图",
            label: "双师护航有序乘车实拍",
            size: "1536x1024",
            sceneBrief: `Candid documentary photograph of teachers guiding Chinese ${gradeStr} students orderly onto a clean modern tour coach during a study tour, natural daylight`,
          },
          {
            slot: "ppt_closing_srv_b",
            photoRole: "左侧下图",
            label: "营养团餐与后勤照护实拍",
            size: "1536x1024",
            sceneBrief: `Candid documentary photograph of Chinese ${gradeStr} students enjoying tidy nutritious meals in a bright clean dining hall supervised warmly by teachers`,
          },
        ],
      })
    );
  }

  // ==================== 末页：封底致谢（全出血实拍收官大片） ====================
  items.push(
    makeSlideItem({
      slideNo: items.length + 1,
      slot: "ppt_closing_end",
      phase: "closing",
      layoutArchetype: "hero_fullbleed",
      pageRole: "封底页 · 结语致谢与启程寄语（全出血纪实摄影）",
      label: `${dest}研学圆满收官实拍大片`,
      layoutHint: "全出血纪实摄影收官大片（padding: 0 铺满 100%）+ 柔和渐变护眼遮罩 + 结语寄语与机构落款",
      photos: [
        {
          slot: "ppt_closing_end",
          photoRole: "封底全出血主图",
          label: sceneOnlyPoster ? "场馆与科技空间圆满收官实拍" : "圆满收官主题场景实拍",
          size: heroSize,
          sceneBrief: sceneOnlyPoster
            ? `Atmospheric wide-angle architectural real-world photograph of a luminous blue-lit modern science museum atrium and starry planetarium ceiling in ${dest}, clean minimalist depth for thank-you typography, ABSOLUTELY NO people, NO students`
            : `Warm golden-hour wide-angle architectural and campus horizon photograph in ${dest} symbolizing growth and future exploration for a "${theme}" study tour, natural authentic sunlight and crisp DSLR depth of field, NO close-up faces`,
        },
      ],
    })
  );

  // 若用户明确规定总页数，保住首尾与核心行程
  if (targetPageCount > 0 && targetPageCount < items.length) {
    const cover = items.filter((i) => i.phase === "cover");
    const bg = items.filter((i) => i.phase === "background");
    const sched = items.filter((i) => i.phase === "schedule");
    const closing = items.filter((i) => i.phase === "closing");

    const keepClosing = closing.slice(-1);
    const keepBg = targetPageCount <= 5 ? [] : bg.slice(0, 1);
    const schedBudget = Math.max(1, targetPageCount - cover.length - keepBg.length - keepClosing.length);
    const trimmed = [...cover, ...keepBg, ...sched.slice(0, schedBudget), ...keepClosing].slice(
      0,
      targetPageCount
    );
    return trimmed.map((item, idx) => ({ ...item, slideNo: idx + 1 }));
  }

  return items.map((item, idx) => ({ ...item, slideNo: idx + 1 }));
}

/**
 * 构建后台写死的《研学方案 PPT》结构、视觉与配色底层规范：
 * 除非用户在对话框中明确提出更改，否则严格锁死：
 * 1. 100% 真实单反纪实摄影风（零漫画/动漫/插画）
 * 2. 一页多图（每页 2~3 张真实实拍图，轮换左2竖拼 / 横排3图 / 左文右1+2拼贴）
 * 3. 全套内页统一暖纸白底色（#F8F5F0）+ 单一主题强调色（严禁一会儿深蓝一会儿黑底冲突！）
 */
export function buildLockedProposalPptStructureLines(params: {
  project: Project;
  pageCount: number;
  referencePacks: MaterializedReferencePack[];
  slidePlan: ProposalPptSlidePlanItem[];
}): string[] {
  const { project, pageCount, referencePacks, slidePlan } = params;
  const f = project.form;
  const theme = f.courseTheme === "其它" ? f.customTheme || "综合实践" : f.courseTheme || "研学实践";
  const checkedDays = project.plan?.itinerary.filter((d) => d.checked) || [];
  const days = Math.max(1, f.days || checkedDays.length || 1);
  const overrideRule = getActiveProposalStructureOverride(project);
  const palette = resolveLockedPptPalette(theme);

  const lines: string[] = [
    "",
    `## 五、研学方案 PPT 底层视觉、配色与多图版式铁律（后台默认锁死，除非用户另有要求！）`,
  ];

  if (overrideRule) {
    lines.push(
      `> **⚡ 已检测到用户在对话框中主动引导修改的结构/视觉规则（最高优先级）**：`,
      `> ${overrideRule.replace(/\n/g, "\n> ")}`,
      `- 请严格优先执行上方用户的定制要求；用户未要求改动的部分，一律保持下方默认的「真实纪实实拍 + 一页多图拼贴 + 统一暖纸白底色」规范。`
    );
  } else {
    lines.push(
      `> **🔒 后台写死标杆成品视觉体系（未经用户在对话框主动更改，严禁偏离！）**：`,
      NATURAL_COPYWRITING_RULES,
      `> 1. **100% 真实纪实实拍画风**：全部采用后台已生成的真实单反纪实摄影图，**严禁生成或模仿漫画/动漫/扁平插画风格**；`,
      `> 2. **一页多图杂志拼贴（严禁全套千篇一律“单图+文字”！）**：所有核心内页必须嵌入后台为该页配齐的 **2~3 张互不重复实拍图**，严格轮换三大标杆版式：**【左 2 张上下拼贴 + 右文案】→【顶部标题 + 中部横排 3 张等宽实拍图 + 底部双栏细线说明】→【左侧极简编号步骤 + 右侧“上 1 宽图 + 下 2 方图”3 图拼贴】**；`,
      `> 3. **全套内页单一统一配色（彻底杜绝一会儿深蓝、一会儿纯黑、一会儿白底的割裂冲突！）**：`,
      `>    - **仅首页封面（P01）与末页封底**可使用全出血摄影大片配柔和深色护眼遮罩（\`${palette.coverOverlay}\`）；`,
      `>    - **所有内页（P02 至倒数第 2 页）必须 100% 统一使用温暖米白纸感底色 \`${palette.interiorBg}\`**！`,
      `>    - **全套文字与强调色高度统一（${palette.themeLabel}）**：主标题与正文统一暖炭黑 \`${palette.inkPrimary}\`，辅助说明 \`${palette.inkSecondary}\`，主强调色（顶部短横线、时间段、左栏细线）统一 \`${palette.accentPrimary}\`，次强调色（圆点标记、右栏细线、编号）统一 \`${palette.accentSecondary}\`，细分隔线 \`${palette.hairlineBorder}\`；`,
      `>    - **⛔ 严禁在内页中途插入整页深蓝/纯黑底色页，也严禁在浅米白内页底部堆砌深黑/深蓝大矩形色块！** 用「细横线 + 充足留白 + 多张高清实拍图 + 克制精炼短句」打造高级教育提案质感！`,
      "",
      `### 四段式内容叙事结构（本项目 ${days} 天行程）：`,
      `1. **首页封面（P01）**：全出血纪实实拍大片 + 左侧克制深色渐变护眼遮罩 + 主副标题、学校学段与出行日期。`,
      `2. **课程背景与全天/全程节奏（P02）**：采用「左 2 竖拼 + 右侧极简要点」，讲清核心育人主线与清晰时间轴。`,
      `3. **具体安排（P03 ~ 倒数第 2 页，绝对主角）**：${
        days === 1
          ? "按用户精确时间段与活动站点拆页（上午展区参观 → 科技手工实践 → 午间用餐休整 → 下午主题演讲与合影 → 安全护航返程），每页放齐 2~3 张实拍图，文字精炼不堆砌。"
          : `按 Day 1 ~ Day ${days} 逐天展开，每天配齐 2~3 张实拍图，轮换三大拼贴版式。`
      }`,
      `4. **总结保障与封底收官**：安全护航与透明预算概要（${
        project.budget?.total ? `总计 ¥${project.budget.total} / 学生人均 ¥${project.budget.perPerson}` : `目标标准 ¥${f.budgetAmount}`
      }）自然融入内页，末页用全出血纪实摄影封底温暖收官。`,
      `- **⛔ 严禁退化为沉闷的“11 章政府标书体”**（不要塞银行开户行账号税号大表或冗长公文条款）。`
    );
  }

  if (referencePacks.length > 0) {
    lines.push(
      `- 可参考知识库蓝本（\`reference-blueprint.md\`）的页面呼吸感与信息层级，但**标题严禁模仿口号式/对仗式表达，且配色与内页底色必须严格服从上方锁死的统一暖纸白 \`${palette.interiorBg}\` 规范，不可被样板带偏成深浅混杂冲突色！**`
    );
  }

  const totalPhotoCount = slidePlan.reduce((acc, s) => acc + s.photos.length, 0);
  if (pageCount > 0) {
    lines.push(
      `- **精准总页数**：用户明确规定本次总页数为 **恰好 ${pageCount} 页**（共配 ${totalPhotoCount} 张真实实拍图）。`
    );
  } else {
    lines.push(
      `- **建议页面与多图版式清单（共 ${slidePlan.length} 页 · ${totalPhotoCount} 张真实实拍图，零复用）**：`,
      ...slidePlan.map(
        (item) =>
          `  - **P${String(item.slideNo).padStart(2, "0")}** [${item.layoutArchetype} · ${item.photos.length}张图]：${item.pageRole}`
      )
    );
  }

  return lines;
}
