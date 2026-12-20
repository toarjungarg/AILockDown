// Every AI tool AI LockDown knows how to lock, in one place: VS Code's own AI
// settings, AI extensions, and AI command line tools for the terminal.
// To cover a new tool, add it here (and a test in test/catalog/).

/** An AI extension, or every extension from an AI publisher (an ID without a dot). */
export interface CatalogExtension {
  id: string;
  name: string;
}

export const AI_EXTENSIONS: readonly CatalogExtension[] = [
  // Publishers whose extensions are all AI tools.
  { id: "anthropic", name: "Claude Code (and other Anthropic extensions)" },
  { id: "openai", name: "Codex (and other OpenAI extensions)" },
  { id: "codeium", name: "Windsurf Plugin (Codeium)" },
  { id: "tabnine", name: "Tabnine" },
  { id: "supermaven", name: "Supermaven" },
  { id: "continue", name: "Continue" },
  { id: "saoudrizwan", name: "Cline" },
  { id: "rooveterinaryinc", name: "Roo Code" },
  { id: "kilocode", name: "Kilo Code" },
  { id: "augment", name: "Augment Code" },
  { id: "blackboxapp", name: "Blackbox AI" },
  { id: "bito", name: "Bito" },
  { id: "tabbyml", name: "Tabby" },
  { id: "phind", name: "Phind" },
  { id: "zencoderai", name: "Zencoder" },
  { id: "codium", name: "Qodo Gen" },
  { id: "smallcloud", name: "Refact.ai" },
  // Single extensions.
  { id: "github.copilot", name: "GitHub Copilot" },
  { id: "github.copilot-chat", name: "GitHub Copilot Chat" },
  { id: "github.copilot-labs", name: "GitHub Copilot Labs" },
  { id: "ms-azuretools.vscode-azure-github-copilot", name: "GitHub Copilot for Azure" },
  { id: "google.geminicodeassist", name: "Gemini Code Assist" },
  { id: "google.gemini-cli-vscode-ide-companion", name: "Gemini CLI Companion" },
  { id: "amazonwebservices.amazon-q-vscode", name: "Amazon Q" },
  { id: "sourcegraph.cody-ai", name: "Cody" },
  { id: "sourcegraph.amp", name: "Amp" },
  { id: "visualstudioexptteam.vscodeintellicode", name: "IntelliCode" },
  { id: "visualstudioexptteam.intellicode-api-usage-examples", name: "IntelliCode API Usage Examples" },
  { id: "ms-dotnettools.vscodeintellicode-csharp", name: "IntelliCode for C# Dev Kit" },
  { id: "ms-windows-ai-studio.windows-ai-studio", name: "AI Toolkit" },
  { id: "danielsanmedium.dscodegpt", name: "CodeGPT" },
  { id: "meshintelligenttechnologiesinc.pieces-vscode", name: "Pieces" },
  { id: "rjmacarthy.twinny", name: "twinny" },
  { id: "ex3ndr.llama-coder", name: "Llama Coder" },
  { id: "huggingface.huggingface-vscode", name: "llm-vscode (Hugging Face)" },
  { id: "genieai.chatgpt-vscode", name: "Genie AI" },
  { id: "gencay.vscode-chatgpt", name: "ChatGPT (gencay)" },
  { id: "timkmecl.chatgpt", name: "ChatGPT (timkmecl)" },
  { id: "feiskyer.chatgpt-copilot", name: "ChatGPT Copilot" },
  { id: "easycodeai.chatgpt-gpt4-gpt3-vscode", name: "EasyCode" },
  { id: "mintlify.document", name: "Mintlify Doc Writer" },
];

/** A terminal command to stop (only with the listed subcommands, if there are any). */
export interface CatalogCommand {
  command: string;
  name: string;
  subcommands?: readonly string[];
}

export const AI_COMMANDS: readonly CatalogCommand[] = [
  { command: "claude", name: "Claude Code" },
  { command: "codex", name: "Codex CLI" },
  { command: "gemini", name: "Gemini CLI" },
  { command: "copilot", name: "GitHub Copilot CLI" },
  { command: "gh", name: "GitHub Copilot in the GitHub CLI", subcommands: ["copilot"] },
  { command: "code", name: "VS Code chat from the terminal", subcommands: ["chat"] },
  { command: "code-insiders", name: "VS Code chat from the terminal", subcommands: ["chat"] },
  { command: "aider", name: "Aider" },
  { command: "cursor-agent", name: "Cursor Agent" },
  { command: "opencode", name: "opencode" },
  { command: "amp", name: "Amp" },
  { command: "qwen", name: "Qwen Code" },
  { command: "crush", name: "Crush" },
  { command: "q", name: "Amazon Q CLI", subcommands: ["chat", "translate", "inline"] },
  { command: "kiro-cli", name: "Kiro CLI" },
  { command: "droid", name: "Factory Droid" },
  { command: "auggie", name: "Augment CLI" },
  { command: "cline", name: "Cline CLI" },
  { command: "kilocode", name: "Kilo Code CLI" },
  { command: "cn", name: "Continue CLI" },
  { command: "jules", name: "Jules" },
  { command: "kimi", name: "Kimi CLI" },
  { command: "cody", name: "Cody CLI" },
  { command: "llm", name: "LLM" },
  { command: "sgpt", name: "ShellGPT" },
  { command: "tgpt", name: "tgpt" },
  { command: "mods", name: "mods" },
  { command: "aichat", name: "AIChat" },
  { command: "chatgpt", name: "ChatGPT command line tools" },
  { command: "openai", name: "OpenAI command line tool" },
  { command: "interpreter", name: "Open Interpreter" },
  { command: "mentat", name: "Mentat" },
  { command: "gpte", name: "GPT Engineer" },
  { command: "plandex", name: "Plandex" },
  { command: "ollama", name: "Ollama", subcommands: ["run"] },
];

/** Package names (npm, pip, Homebrew) that install or run an AI tool. */
export const AI_PACKAGES: readonly { name: string; tool: string }[] = [
  // npm
  { name: "@anthropic-ai/claude-code", tool: "Claude Code" },
  { name: "@openai/codex", tool: "Codex CLI" },
  { name: "@google/gemini-cli", tool: "Gemini CLI" },
  { name: "@github/copilot", tool: "GitHub Copilot CLI" },
  { name: "@githubnext/github-copilot-cli", tool: "GitHub Copilot CLI" },
  { name: "@qwen-code/qwen-code", tool: "Qwen Code" },
  { name: "opencode-ai", tool: "opencode" },
  { name: "@sourcegraph/amp", tool: "Amp" },
  { name: "@augmentcode/auggie", tool: "Augment CLI" },
  { name: "@continuedev/cli", tool: "Continue CLI" },
  { name: "@charmland/crush", tool: "Crush" },
  { name: "@kilocode/cli", tool: "Kilo Code CLI" },
  { name: "cline", tool: "Cline CLI" },
  // Python (pip, pipx, uv)
  { name: "aider-chat", tool: "Aider" },
  { name: "aider-install", tool: "Aider" },
  { name: "shell-gpt", tool: "ShellGPT" },
  { name: "llm", tool: "LLM" },
  { name: "open-interpreter", tool: "Open Interpreter" },
  { name: "mentat", tool: "Mentat" },
  { name: "gpt-engineer", tool: "GPT Engineer" },
  // Homebrew
  { name: "claude-code", tool: "Claude Code" },
  { name: "codex", tool: "Codex CLI" },
  { name: "gemini-cli", tool: "Gemini CLI" },
  { name: "copilot-cli", tool: "GitHub Copilot CLI" },
  { name: "aider", tool: "Aider" },
  { name: "opencode", tool: "opencode" },
  { name: "crush", tool: "Crush" },
  { name: "ollama", tool: "Ollama" },
  { name: "aichat", tool: "AIChat" },
  { name: "mods", tool: "mods" },
  { name: "plandex", tool: "Plandex" },
];

/** Text in the address of an AI tool's install script (run with curl, wget and similar). */
export const AI_INSTALLER_URLS: readonly { part: string; tool: string }[] = [
  { part: "claude.ai/install", tool: "Claude Code" },
  { part: "opencode.ai/install", tool: "opencode" },
  { part: "ampcode.com/install", tool: "Amp" },
  { part: "cursor.com/install", tool: "Cursor Agent" },
  { part: "app.factory.ai/cli", tool: "Factory Droid" },
  { part: "aider.chat/install", tool: "Aider" },
  { part: "ollama.com/install", tool: "Ollama" },
  { part: "gh.io/copilot-install", tool: "GitHub Copilot CLI" },
];

/** A setting to change while locked. */
export interface CatalogSetting {
  key: string;
  /** The value while locked. */
  value: unknown;
  /** What it controls, for "Show What's Locked". */
  label: string;
  /**
   * builtIn: VS Code's own AI (aiLockdown.blockBuiltInAI).
   * inline: inline suggestions from every extension (aiLockdown.blockInlineSuggestions).
   * extension: an AI extension's own switch, used only when aiLockdown.blockExtensions is off.
   */
  group: "builtIn" | "inline" | "extension";
  /** A workspace's own settings can override it (true for everything but app-wide settings). */
  workspace: boolean;
  /**
   * Changing it makes VS Code restart its extension host (so AI LockDown is
   * stopped mid-way). Such settings are written last when locking and unlocking.
   */
  restartsExtensionHost?: boolean;
}

export const AI_SETTINGS: readonly CatalogSetting[] = [
  { key: "chat.disableAIFeatures", value: true, label: "VS Code's built-in AI (chat, agents and Copilot)", group: "builtIn", workspace: true, restartsExtensionHost: true },
  { key: "chat.agent.enabled", value: false, label: "Agent mode in chat", group: "builtIn", workspace: true },
  { key: "chat.copilotCliCommand.enabled", value: false, label: "The copilot command in terminals", group: "builtIn", workspace: false },
  { key: "workbench.settings.showAISearchToggle", value: false, label: "AI search in the Settings editor", group: "builtIn", workspace: true },
  { key: "editor.inlineSuggest.enabled", value: false, label: "Inline suggestions (ghost text) from every extension", group: "inline", workspace: true },
  { key: "github.copilot.enable", value: { "*": false }, label: "GitHub Copilot completions", group: "extension", workspace: true },
  { key: "github.copilot.nextEditSuggestions.enabled", value: false, label: "GitHub Copilot next edit suggestions", group: "extension", workspace: true },
  { key: "codeium.enableConfig", value: { "*": false }, label: "Windsurf Plugin completions", group: "extension", workspace: true },
  { key: "continue.enableTabAutocomplete", value: false, label: "Continue autocomplete", group: "extension", workspace: true },
  { key: "cody.autocomplete.enabled", value: false, label: "Cody autocomplete", group: "extension", workspace: true },
];

/** The settings that make VS Code restart its extension host when they change. */
export const RESTART_SETTING_KEYS: readonly string[] = AI_SETTINGS.filter((item) => item.restartsExtensionHost === true).map((item) => item.key);
