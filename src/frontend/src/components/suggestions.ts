/**
 * Contextual follow-up prompts offered after an agent turn finishes.
 *
 * Contract: pure text rules over the last user prompt (reply only gates the
 * turn). Returns 2–3 short user-voice suggestions; no DOM/storage/network.
 */
function clean(value: string): string {
  return String(value || "").replace(/\s+/g, " ").trim();
}

/** Pull the subject phrase out of a user prompt for topic-aware suggestions. */
function topicOf(user: string): string {
  const quoted = /["“'`]([^"”'`]{3,60})["”'`]/.exec(user);
  if (quoted?.[1]) return clean(quoted[1]);
  let topic = user;
  topic = topic.replace(/https?:\/\/\S+/gi, " ");
  topic = topic.replace(
    /(?:(?:~|\.{1,2})?\/)?(?:[\w.@%+-]+\/)*[\w.@%+-]+\.(?:md|txt|py|ts|tsx|js|jsx|json|css|html?|ya?ml|csv|pdf|zip)/gi,
    " ",
  );
  topic = topic.replace(
    /^(?:(?:can|could|would|will)\s+you\s+|please\s+|help\s+me\s+(?:to\s+)?|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+|let'?s\s+)?(?:(?:research|find(?:\s+out)?|explain|summari[sz]e|analy[sz]e|compare|describe|review|audit|write|draft|create|make|build|generate|give(?:\s+me)?|show(?:\s+me)?|tell\s+me(?:\s+about)?|list|check|fix|debug|update|refactor|implement|add|remove|investigate|look\s+into)\b\s*)/i,
    "",
  );
  topic = topic.replace(/\s+(?:and\s+)?(?:write|save|put|store|output|create|make|send|return)\b[\s\S]*$/i, "");
  topic = topic.replace(/\s+(?:to|into|in)\s+[\w./-]+\s*$/i, "");
  topic = clean(topic).replace(/[?.!:,;]+$/g, "").trim();
  if (/^(?:how|what|which|who|when|where|why|is|are|can|should|do|does|did)\b/i.test(topic)) return "";
  const words = topic.split(" ");
  if (words.length > 8) topic = words.slice(0, 8).join(" ");
  return topic;
}

/** Derive 2–3 follow-up prompts from the user's previous prompt. */
export function suggestFollowUps(userText: string, reply: string): string[] {
  const answer = clean(reply);
  if (!answer) return [];
  const user = clean(userText);
  if (!user) return ["Tell me more about this", "Give me a concrete example", "What should I do next?"];
  const lower = user.toLowerCase();
  const topic = topicOf(user);
  const about = topic || "this";

  if (/^(hi|hey|hello|thanks|thank you|yo|sup)\b/i.test(user) && user.length < 60) {
    return ["What can you help me with?", "Show me an example", "Start a task for me"];
  }
  const hasCode = /\b(code|function|component|class|script|bug|error|stack trace|refactor|implement|typescript|javascript|python|rust|react|sql|api)\b/i.test(user);
  if (hasCode) {
    return ["Explain the code step by step", "Add edge-case handling", "Write tests for this"];
  }
  const hasCompare = /\b(compare|comparison|versus|vs\.?|differences?)\b/i.test(user);
  if (hasCompare) {
    return [`Compare ${about} in more detail`, "Show the trade-offs", "Which option fits best?"];
  }
  const hasPlan = /\b(plan|steps|step-by-step|todo|checklist|how do i|how to|setup|install|migrate|fix|debug)\b/i.test(user);
  if (hasPlan) {
    return ["Turn this into a step-by-step plan", "What should I do first?", "Show me the fastest path"];
  }
  const hasReport = /\b(report|write|draft|document)\b/i.test(user);
  const hasResearch = /\b(research|summari[sz]e|analy[sz]e|explain|history|overview|background|investigate|find out|learn about)\b/i.test(user);
  if (hasResearch || hasReport) {
    return [
      `Tell me more about ${about}`,
      hasReport ? "Review the report for accuracy" : "Give me a concise summary",
      hasReport ? "Add a short executive summary" : "What should I explore next?",
    ];
  }
  const hasPaths = /\b[\w.-]+\/[\w./-]+|\b[\w./-]+\.(?:py|ts|tsx|rs|json|md|ya?ml|css|html?)\b/i.test(user);
  if (hasPaths) {
    return ["Show me the files involved", "What should I change first?", "Walk me through the fix"];
  }
  const hasList = /^\s*(?:\d+[.)]|[-*])\s+/m.test(user) || /\b(list|ideas|options|suggestions|examples)\b/i.test(user);
  if (hasList) {
    return ["Expand on the first point", "Give me a concrete example", "Turn this into an action plan"];
  }
  if (topic) {
    return [`Tell me more about ${topic}`, "Give me a concrete example", "What should I do next?"];
  }
  return ["Give me a concrete example", "Show the full details", "What should I do next?"];
}
