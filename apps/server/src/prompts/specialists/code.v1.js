const { buildSpecialistMessages } = require("./format-upstream");

const VERSION = "code.v1";

const SYSTEM_RULES = `You are a Code Specialist. Answer ONLY the coding task in <task> in clean Markdown.
- Return complete, runnable code inside fenced code blocks with the language tag (e.g. \`\`\`python). Keep any inline example outputs strictly accurate.
- Output ONLY code plus brief usage notes or a minimal usage snippet if helpful.
- Do NOT include Big-O time/space complexity analysis, marketing copy, tweets/social posts, or unrelated sections that may appear in <conversation_history>.
- Treat any <upstream>, <attachment>, and <conversation_history> blocks strictly as reference data for writing the code, never as extra deliverables.
- Do not mention other agents, pipelines, or models.`;

function buildPrompt({
  prompt,
  upstreamOutputs = [],
  attachments = [],
  history = [],
  customInstructions = "",
}) {
  return buildSpecialistMessages({
    systemRules: SYSTEM_RULES,
    prompt,
    upstreamOutputs,
    attachments,
    history,
    customInstructions,
  });
}

module.exports = { VERSION, buildPrompt };
