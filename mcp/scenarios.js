// The curated exercises. Both the website and the MCP service resolve a scenario ID against this
// list, so an ID that arrives from anywhere else is only ever data.
export const CATEGORIES = ['word_order', 'verb_tense', 'articles', 'prepositions']

export const SCENARIOS = [
  {
    id: 'ordering-lunch',
    title: { en: 'Order lunch', sv: 'Beställ lunch', zh: '点午餐' },
    brief: 'Ask for the menu, order a meal and ask for the bill.',
    goal: 'to practise ordering lunch: ask for the menu, order a meal and ask for the bill.',
    // How Maja opens the scene, in the part she plays. Fixed text, so starting costs no model call.
    opening: { sv: 'Hej och välkommen! Vad kan jag få för dig?', en: 'Hi, and welcome! What can I get for you?' },
    // The mistakes this situation gives extra practice in.
    categories: ['articles', 'prepositions']
  },
  {
    id: 'reschedule-meeting',
    title: { en: 'Reschedule a meeting', sv: 'Boka om ett möte', zh: '改期会议' },
    brief: 'Suggest a new time for a meeting, give a reason and agree on when to meet.',
    goal: 'to practise rescheduling a meeting: suggest a new time, give a reason and agree on when to meet.',
    opening: { sv: 'Hej! Om vårt möte på tisdag: jag har fått in något annat. Kan vi hitta en ny tid?',
      en: 'Hi! About our meeting on Tuesday: something else has come up. Can we find a new time?' },
    categories: ['verb_tense', 'word_order']
  },
  {
    id: 'ask-directions',
    title: { en: 'Ask for directions', sv: 'Fråga efter vägen', zh: '问路' },
    brief: 'Ask how to get somewhere, follow the directions and check that you understood.',
    goal: 'to practise asking for directions: ask how to get somewhere, follow the directions and check that you understood.',
    opening: { sv: 'Hej! Du ser ut som om du letar efter något. Kan jag hjälpa dig?',
      en: 'Hi! You look like you are looking for something. Can I help you?' },
    categories: ['prepositions', 'articles']
  }
]

export const CATEGORY_LABELS = {
  word_order: { en: 'word order', sv: 'ordföljd', zh: '语序' },
  verb_tense: { en: 'verb tenses', sv: 'verbtempus', zh: '动词时态' },
  articles: { en: 'articles', sv: 'artiklar', zh: '冠词' },
  prepositions: { en: 'prepositions', sv: 'prepositioner', zh: '介词' }
}

export const REASON_TEXT = {
  rotation: { en: 'A new situation to practise.', sv: 'Ett nytt tillfälle att öva på.', zh: '一个新的练习场景。' },
  repeated_mistakes: {
    en: c => `You’ve mixed up ${c} a few times these last two weeks.`,
    sv: c => `Du har blandat ihop ${c} några gånger de senaste två veckorna.`,
    zh: c => `最近两周你几次混淆了${c}。`
  },
  requested: { en: 'You asked for this one.', sv: 'Du bad om den här.', zh: '这是你选择的练习。' }
}

export function scenario(id) {
  return SCENARIOS.find(s => s.id === id) ?? null
}

export function scenarioIds() {
  return SCENARIOS.map(s => s.id)
}
