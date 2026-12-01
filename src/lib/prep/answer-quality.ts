import { PREP_UI_PLACEHOLDER_ANSWERS } from "@/lib/prep/ui-copy";

/** Detect whether text is primarily Chinese, Hindi (Devanagari) or English. */
export function detectAnswerLanguage(text: string): "zh" | "hi" | "en" | null {
  const cjk = (text.match(/[一-鿿]/g) ?? []).length;
  const devanagari = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  const latin = (text.match(/[a-zA-Z]/g) ?? []).length;
  if (cjk >= 2 && cjk >= latin && cjk >= devanagari) return "zh";
  if (devanagari >= 2 && devanagari >= latin) return "hi";
  if (latin >= 3 && latin > cjk && latin > devanagari) return "en";
  return null;
}

/** Language for coach feedback / TTS — prefer the candidate's spoken language. */
export function resolvePrepResponseLanguage(
  interviewLanguage: string,
  answerText?: string,
): string {
  const lang = interviewLanguage?.toLowerCase() ?? "en";
  const isHindiInterview = lang.startsWith("hi");
  const detected = answerText ? detectAnswerLanguage(answerText) : null;
  // Students in a Hindi interview often answer in romanised Hinglish, which
  // reads as Latin script; keep coaching them in Hindi.
  if (detected === "en" && isHindiInterview) return "hi";
  if (detected) return detected;
  if (lang.startsWith("zh")) return "zh";
  if (isHindiInterview) return "hi";
  return "en";
}

const NON_SUBSTANTIVE_PATTERNS: RegExp[] = [
  /^(你好|您好)[，,]?\s*(听得到|能听到|可以听到|听得见)/,
  /^(hi|hello|hey)[,.]?\s*(can you hear|are you there|testing)/i,
  /^testing[!.]?$/i,
  /^test[!.]?$/i,
  /听得到我说话吗/,
  /能听到我说话吗/,
  /can you hear me/i,
  /are you there/i,
  /麦克风.{0,8}(测试|试音|听得到|能听|检查)/,
  /(测试|试音|检查).{0,8}麦克风/,
  /\b(?:mic|microphone)\s*(?:test|check|testing)\b/i,
  /^(?:testing\s+)?(?:my\s+)?(?:mic|microphone)[!.?]?$/i,
];

/** True when the candidate did not attempt to answer the interview question. */
export function isNonSubstantiveAnswer(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;

  const normalized = trimmed.replace(/\s+/g, " ");
  if (NON_SUBSTANTIVE_PATTERNS.some((p) => p.test(normalized))) {
    return true;
  }

  // Very short meta / check-in without interview content
  if (trimmed.length <= 24) {
    const metaHints =
      /听|hear|test|hello|你好|您好|在吗|听得|麦克风|mic|say something|能听到/i;
    const interviewHints =
      /因为|经验|工作|项目|客户|销售|美妆|beauty|role|team|result|负责|做过|擅长/i;
    if (metaHints.test(trimmed) && !interviewHints.test(trimmed)) {
      return true;
    }
  }

  return false;
}

const COACH_ECHO_PATTERNS: RegExp[] = [
  /请(重新)?思考/,
  /着重展示/,
  /转化为.{0,12}(逻辑|能力)/,
  /沉淀的.{0,8}经验/,
  /应对话术/,
  /服务意识/,
  /(?:而非|而不是).{0,8}(实操|练习|角色)/,
  /停留在.{0,12}(层面|水平)/,
  /复述.{0,6}建议/,
  /未进入角色/,
  /角色扮演/,
  /具体话术/,
  /STAR.{0,6}原则/,
  /please (re)?think (about|through)/i,
  /focus on demonstrating/i,
  /transform.{0,20}into/i,
  /service awareness/i,
  /role[- ]?play/i,
  /instead of (actually )?(practicing|answering)/i,
  /repeating (the )?(suggestion|feedback|coach)/i,
  /did not enter (the )?role/i,
];

const META_PROMPT_ANSWER_PATTERNS: RegExp[] = [
  /^generate\s+(a\s+)?sample\s+answer/i,
  /^write\s+(me\s+)?(a\s+)?sample\s+answer/i,
  /^create\s+(a\s+)?sample\s+answer/i,
  /^show\s+(me\s+)?(the\s+)?suggested\s+answer/i,
  /grounded\s+in\s+your\s+(jd|resume|job\s+description)/i,
  /sample\s+answer\s+(for|based\s+on|grounded)/i,
  /suggested\s+answer\s+(for|based\s+on|please)/i,
  /please\s+generate\s+(a\s+)?(sample\s+)?answer/i,
  /根据.{0,12}(简历|JD|岗位).{0,12}生成.{0,8}答案/,
  /生成.{0,8}(参考|示例|样本|标准)答案/,
  /^(请)?(给出|生成|写).{0,6}参考答案/,
];

const ANSWER_SUBSTANCE_MARKERS: RegExp[] = [
  /\b(I am|I'm|I have|I worked|my name is|my experience)\b/i,
  /我叫|我是|我有|我的|做过|负责|经历|客户|项目|销售|护理|美妆/,
];

const SITUATIONAL_QUESTION_PATTERNS: RegExp[] = [
  /假设/,
  /如果.{0,20}(顾客|客户|客人)/,
  /随便看看/,
  /走进.{0,6}(柜台|门店|店)/,
  /suppose a customer/i,
  /walks? into (the )?(counter|store)/i,
  /just (looking|browsing)/i,
];

const SCENARIO_DELIVERY_PATTERNS: RegExp[] = [
  /我会(说|先|这样|对|主动|走上|迎)/,
  /我说[:：]/,
  /面对(这位|这个|那位)/,
  /可以这样(说|沟通|回应)/,
  /您好.{0,20}(欢迎|需要|帮)/,
  /I would (say|start|approach|greet)/i,
  /I('d| will) (tell|ask|offer|say)/i,
  /"[^"]{12,}"/,
  /「[^」]{10,}」/,
];

const POOR_ATTEMPT_FEEDBACK_PATTERNS: RegExp[] = [
  /未进入角色/,
  /未回答/,
  /没有(直接|针对)/,
  /复述/,
  /停留在/,
  /偏题/,
  /空洞/,
  /只.{0,4}建议/,
  /did not (answer|enter)/i,
  /off[- ]?topic/i,
  /repeating/i,
  /meta\b/i,
  /not a direct/i,
];

export type PriorAttemptForScoring = {
  answerText: string;
  feedbackSummary: string;
  feedbackImprovements?: string[];
};

function normalizeAnswerForMatch(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/** UI placeholder or a request for the AI to write an answer — not the candidate's response. */
export function isMetaPromptOrUiPlaceholderAnswer(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;

  const norm = normalizeAnswerForMatch(trimmed);
  for (const placeholder of PREP_UI_PLACEHOLDER_ANSWERS) {
    if (norm === normalizeAnswerForMatch(placeholder)) return true;
  }

  if (META_PROMPT_ANSWER_PATTERNS.some((p) => p.test(trimmed))) {
    return true;
  }

  const asksAi =
    /^(generate|write|create|give\s+me|show\s+me|please\s+(generate|write))/i.test(
      trimmed,
    ) &&
    /sample\s+answer|suggested\s+answer|jd|resume|job\s+description|参考答案|示例答案/i.test(
      trimmed,
    );
  if (asksAi && !ANSWER_SUBSTANCE_MARKERS.some((p) => p.test(trimmed))) {
    return true;
  }

  return false;
}

/** True when the text is not a genuine self-introduction / scenario response. */
export function lacksInterviewSubstance(answerText: string): boolean {
  if (isMetaPromptOrUiPlaceholderAnswer(answerText)) return true;
  const trimmed = answerText.trim();
  if (trimmed.length < 20) return true;
  if (ANSWER_SUBSTANCE_MARKERS.some((p) => p.test(trimmed))) return false;
  if (
    /generate|sample answer|suggested answer|write me|show me|生成答案|参考答案/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return trimmed.length < 90;
}

export function isSituationalQuestion(questionText?: string): boolean {
  const q = questionText?.trim() ?? "";
  if (!q) return false;
  return SITUATIONAL_QUESTION_PATTERNS.some((p) => p.test(q));
}

/** Candidate spoke in-role with concrete scenario actions or script. */
export function hasScenarioDelivery(answerText: string): boolean {
  const trimmed = answerText.trim();
  if (!trimmed) return false;
  return SCENARIO_DELIVERY_PATTERNS.some((p) => p.test(trimmed));
}

/** Meta commentary or echo of coach tips — not an actual interview answer. */
export function isCoachEchoOrMetaAnswer(
  answerText: string,
  questionText?: string,
): boolean {
  if (isNonSubstantiveAnswer(answerText)) return false;
  if (isMetaPromptOrUiPlaceholderAnswer(answerText)) return true;

  const trimmed = answerText.trim();
  if (hasScenarioDelivery(trimmed)) return false;

  const coachHits = COACH_ECHO_PATTERNS.filter((p) => p.test(trimmed)).length;
  const instructive =
    /请|应该|需要|建议|着重|转化|原则|层面|思考|展示/i.test(trimmed) &&
    !hasScenarioDelivery(trimmed);

  if (coachHits >= 2) return true;
  if (coachHits >= 1 && instructive) return true;

  if (
    isSituationalQuestion(questionText) &&
    instructive &&
    !hasScenarioDelivery(trimmed)
  ) {
    return true;
  }

  return false;
}

function sharesSignificantTextOverlap(
  answerNorm: string,
  otherText: string,
  minLen: number,
): boolean {
  const otherNorm = normalizeForOverlap(otherText);
  if (otherNorm.length < minLen || answerNorm.length < minLen) return false;
  const shorter = answerNorm.length <= otherNorm.length ? answerNorm : otherNorm;
  const longer = answerNorm.length > otherNorm.length ? answerNorm : otherNorm;
  const maxLen = Math.min(shorter.length, 96);
  for (let len = maxLen; len >= minLen; len--) {
    for (let i = 0; i <= shorter.length - len; i++) {
      if (longer.includes(shorter.slice(i, i + len))) return true;
    }
  }
  return false;
}

function normalizeForOverlap(text: string): string {
  return text
    .replace(/\s+/g, "")
    .replace(
      /[，,。．.！!？?、；;：:""''「」『』（）()\[\]【】《》〈〉—\-·…]/g,
      "",
    )
    .toLowerCase();
}

/** Answer largely copies prior attempt feedback or improvements. */
export function overlapsPriorCoachFeedback(
  answerText: string,
  previousAttempts?: PriorAttemptForScoring[],
): boolean {
  if (!previousAttempts?.length) return false;
  const answerNorm = normalizeForOverlap(answerText);
  if (answerNorm.length < 16) return false;

  for (const attempt of previousAttempts) {
    const sources = [
      attempt.feedbackSummary,
      ...(attempt.feedbackImprovements ?? []),
      attempt.answerText,
    ].filter(Boolean);

    for (const source of sources) {
      if (sharesSignificantTextOverlap(answerNorm, source, 18)) {
        return true;
      }
    }
  }

  return false;
}

export function feedbackIndicatesPoorAttempt(feedback: {
  verdict?: string;
  summary?: string;
}): boolean {
  const blob = `${feedback.verdict ?? ""} ${feedback.summary ?? ""}`;
  return POOR_ATTEMPT_FEEDBACK_PATTERNS.some((p) => p.test(blob));
}

export type PrepFeedbackScoreFields = {
  score: number;
  verdict: string;
  summary: string;
  strengths: string[];
};

export type PrepScoreGuardrailContext = {
  questionText?: string;
  previousAttempts?: PriorAttemptForScoring[];
};

/** Cap inflated LLM scores for meta / coach-echo answers. */
export function capPrepContentScore(
  answerText: string,
  score: number,
  feedback: PrepFeedbackScoreFields,
  ctx?: PrepScoreGuardrailContext,
): number {
  let cap = 10;

  if (isNonSubstantiveAnswer(answerText)) cap = Math.min(cap, 2);
  if (isMetaPromptOrUiPlaceholderAnswer(answerText)) {
    cap = Math.min(cap, 1);
  } else if (lacksInterviewSubstance(answerText)) {
    cap = Math.min(cap, 2);
  }
  if (isCoachEchoOrMetaAnswer(answerText, ctx?.questionText)) {
    cap = Math.min(cap, 3);
  }
  if (feedbackIndicatesPoorAttempt(feedback)) {
    cap = Math.min(cap, 3);
  }
  if (
    isSituationalQuestion(ctx?.questionText) &&
    !hasScenarioDelivery(answerText) &&
    !isNonSubstantiveAnswer(answerText)
  ) {
    const looksLikePlan =
      /请|应该|需要|建议|思考|展示|转化|原则/i.test(answerText) &&
      !hasScenarioDelivery(answerText);
    if (looksLikePlan) cap = Math.min(cap, 3);
  }

  return Math.min(Math.max(1, score), cap);
}

export function applyPrepScoreGuardrails<
  T extends PrepFeedbackScoreFields,
>(answerText: string, feedback: T, ctx?: PrepScoreGuardrailContext): T {
  const capped = capPrepContentScore(answerText, feedback.score, feedback, ctx);
  const strengths =
    capped <= 3 &&
    (isMetaPromptOrUiPlaceholderAnswer(answerText) ||
      lacksInterviewSubstance(answerText) ||
      isCoachEchoOrMetaAnswer(answerText, ctx?.questionText) ||
      feedbackIndicatesPoorAttempt(feedback))
      ? []
      : feedback.strengths;

  return { ...feedback, score: capped, strengths };
}

/*
 * Built-in practice feedback, shown without the AI (non-answers) or when the AI
 * could not respond. It must fit any interview question (technical, viva or HR),
 * so it never assumes a particular job, company or industry.
 */

/** The student pasted a prompt or placeholder text instead of answering. */
export function buildMetaPromptFeedback(responseLanguage: string) {
  const isZh = responseLanguage === "zh";
  return {
    score: 1,
    verdict: isZh ? "未作答，仅粘贴提示语" : "Did not answer — pasted a prompt",
    summary: isZh
      ? "你提交的是让系统生成参考答案的提示语，并不是你自己的回答。请读题后用自己的话直接作答，不要粘贴侧栏或教练的文案。"
      : "You submitted a prompt asking for a sample answer, not your own response. Read the question and answer it in your own words — do not paste sidebar or coach text.",
    strengths: [] as string[],
    improvements: isZh
      ? [
          "读题后，用第一人称写 3-5 句回答。",
          "第一句直接回答问题，再用一个具体例子支撑。",
          "不要粘贴「Generate a sample answer…」或参考答案面板中的文字。",
        ]
      : [
          "Read the question and write 3-5 sentences in the first person.",
          "Answer the question directly first, then back it up with one concrete example.",
          'Do not paste "Generate a sample answer…" or sidebar placeholder text.',
        ],
    missingSignals: isZh
      ? ["对问题的直接回答", "具体例子", "你的思路或理由"]
      : ["A direct answer to the question", "A concrete example", "Your reasoning"],
    resumeLeverage: [] as string[],
    structureSuggestion: isZh
      ? "结构：直接回答 → 解释原因 → 一个具体例子。"
      : "Structure: direct answer → why → one concrete example.",
    followUpQuestion: "",
    sampleAnswer: "",
    needsUserVerification: [] as string[],
  };
}

/** Rough 1-9 score from length and structure, used only when the AI could not grade. */
export function scoreAnswerHeuristically(answerText: string): number {
  if (isNonSubstantiveAnswer(answerText)) return 1;
  if (isMetaPromptOrUiPlaceholderAnswer(answerText)) return 1;
  if (lacksInterviewSubstance(answerText)) return 2;
  if (isCoachEchoOrMetaAnswer(answerText)) return 2;

  const trimmed = answerText.trim();
  const len = trimmed.length;
  if (len < 18) return 2;
  if (len < 40) return 3;

  let score = 4;
  // Reasoning: explains why or how, not just what.
  if (/因为|所以|原因|why|because|so that|therefore|which means|trade-?off/i.test(trimmed)) {
    score += 1;
  }
  // Evidence: an example, project or experience.
  if (/例如|比如|案例|项目|经历|for example|for instance|such as|project|experience|worked|built|implemented/i.test(trimmed)) {
    score += 1;
  }
  // Outcome or specifics: results, numbers, complexity.
  if (/结果|提升|降低|result|improved|reduced|increased|\d|O\([^)]*\)/i.test(trimmed)) {
    score += 1;
  }
  if (len >= 120) score += 1;
  if (len >= 220) score += 1;

  return Math.min(9, Math.max(2, score));
}

/** The student repeated the coach's tips instead of answering. */
export function buildCoachEchoFeedback(responseLanguage: string) {
  const isZh = responseLanguage === "zh";
  return {
    score: 2,
    verdict: isZh ? "未作答，仅复述建议" : "Did not answer — repeated coaching tips",
    summary: isZh
      ? "你的回复是在重复教练建议或描述“应该怎么做”，并没有真正回答题目。请直接作答，就像在面试官面前一样。"
      : "You repeated coaching tips or described what you should do, without actually answering the question. Answer it directly, as you would in front of the interviewer.",
    strengths: [] as string[],
    improvements: isZh
      ? [
          "不要复述上轮反馈，直接回答题目。",
          "用 2-3 句完整的话回应题目里的具体要求。",
          "补充一个具体例子或你的推理过程。",
        ]
      : [
          "Do not repeat prior feedback — answer the question itself.",
          "Give 2-3 complete sentences that respond to exactly what was asked.",
          "Add one concrete example or walk through your reasoning.",
        ],
    missingSignals: isZh
      ? ["对问题的直接回答", "具体例子", "与题目直接对应"]
      : ["A direct answer", "A concrete example", "Direct question alignment"],
    resumeLeverage: [] as string[],
    structureSuggestion: isZh
      ? "结构：直接回答 → 解释原因 → 一个具体例子。"
      : "Structure: direct answer → why → one concrete example.",
    followUpQuestion: "",
    sampleAnswer: "",
    needsUserVerification: [] as string[],
  };
}

/**
 * Used when the AI coach could not respond (e.g. the provider was overloaded).
 * Says so plainly: the score is only a rough automatic estimate.
 */
export function buildHeuristicFeedback(
  answerText: string,
  responseLanguage: string,
) {
  const isZh = responseLanguage === "zh";
  const score = scoreAnswerHeuristically(answerText);

  if (score <= 2) {
    if (isMetaPromptOrUiPlaceholderAnswer(answerText)) {
      return buildMetaPromptFeedback(responseLanguage);
    }
    if (isCoachEchoOrMetaAnswer(answerText)) {
      return buildCoachEchoFeedback(responseLanguage);
    }
    return buildNonSubstantiveFeedback(answerText, responseLanguage);
  }

  const unavailable = isZh
    ? "AI 教练暂时繁忙，未能完整点评这次回答，下面的分数只是根据长度和结构的粗略估计。请稍后重新提交，获取完整反馈。"
    : "The AI coach was busy and couldn't review this answer in full, so the score is only a rough automatic estimate from length and structure. Submit again in a minute for full feedback.";

  if (score <= 4) {
    return {
      score,
      verdict: isZh ? "快速检查：回答偏短" : "Quick check: answer is short",
      summary: isZh
        ? `${unavailable} 目前回答偏短：请直接回答问题，并补充原因和一个具体例子。`
        : `${unavailable} For now, the answer looks short: answer the question directly, then add your reasoning and one concrete example.`,
      strengths: [] as string[],
      improvements: isZh
        ? [
            "第一句直接回答问题。",
            "解释原因或思路，而不只是给出结论。",
            "补充一个具体例子：项目、代码或亲身经历。",
          ]
        : [
            "Answer the question directly in your first sentence.",
            "Explain why or how, not just what.",
            "Add one concrete example: a project, code you wrote, or an experience.",
          ],
      missingSignals: isZh
        ? ["推理过程", "具体例子"]
        : ["Reasoning", "A concrete example"],
      resumeLeverage: [] as string[],
      structureSuggestion: isZh
        ? "结构：直接回答 → 解释原因 → 一个具体例子。"
        : "Structure: direct answer → why → one concrete example.",
      followUpQuestion: "",
      sampleAnswer: "",
      needsUserVerification: [] as string[],
    };
  }

  return {
    score,
    verdict: isZh ? "快速检查：有基础" : "Quick check: solid start",
    summary: unavailable,
    strengths: isZh
      ? ["回答针对题目，篇幅也足够展开。"]
      : ["You addressed the question with a reasonably full answer."],
    improvements: isZh
      ? [
          "开头一句话直接给出结论。",
          "用一个具体例子或数据支撑你的观点。",
          "说明取舍或边界情况，体现思考深度。",
        ]
      : [
          "Lead with a one-sentence direct answer.",
          "Support it with one concrete example or number.",
          "Mention a trade-off or edge case to show depth.",
        ],
    missingSignals: [] as string[],
    resumeLeverage: [] as string[],
    structureSuggestion: isZh
      ? "结构：直接回答 → 解释原因 → 一个具体例子 → 取舍或总结。"
      : "Structure: direct answer → why → one concrete example → trade-offs or summary.",
    followUpQuestion: "",
    sampleAnswer: "",
    needsUserVerification: [] as string[],
  };
}

/** Greeting, mic check or unrelated chat instead of an answer. */
export function buildNonSubstantiveFeedback(
  answerText: string,
  responseLanguage: string,
) {
  void answerText;
  const isZh = responseLanguage === "zh";
  return {
    score: 1,
    verdict: isZh ? "未回答问题" : "Did not answer the question",
    summary: isZh
      ? "这句话只是打招呼或确认能否听到，并没有回答面试问题。请直接回答题目。"
      : "This was a greeting or connectivity check, not an answer to the interview question. Go ahead and answer the question directly.",
    strengths: [] as string[],
    improvements: isZh
      ? [
          "第一句直接回答问题。",
          "解释你的思路或原因。",
          "补充一个具体例子：项目、代码或亲身经历。",
        ]
      : [
          "Answer the question directly in your first sentence.",
          "Explain your reasoning.",
          "Add one concrete example: a project, code you wrote, or an experience.",
        ],
    missingSignals: isZh
      ? ["对问题的直接回答", "推理过程", "具体例子"]
      : ["A direct answer to the question", "Reasoning", "A concrete example"],
    resumeLeverage: [] as string[],
    structureSuggestion: isZh
      ? "结构：直接回答 → 解释原因 → 一个具体例子。"
      : "Structure: direct answer → why → one concrete example.",
    followUpQuestion: "",
    sampleAnswer: "",
    needsUserVerification: [] as string[],
  };
}
