const fs = require("fs");
const path = require("path");

const WEIGHTS_PATH = path.join(__dirname, "router-weights.json");

/**
 * Optional Fast Path router classifier (TRAINING.md Track A).
 * Returns null until router-weights.json is trained/exported and CLASSIFIER_ENABLED=true.
 */
async function classifyPrompt(_message) {
  if (!fs.existsSync(WEIGHTS_PATH)) {
    return null;
  }
  return null;
}

module.exports = {
  classifyPrompt,
  WEIGHTS_PATH,
};
