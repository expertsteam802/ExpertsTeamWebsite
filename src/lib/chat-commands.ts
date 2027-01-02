import {
  BookOpen,
  Bug,
  Code2,
  FileText,
  GraduationCap,
  Languages,
  ListChecks,
  PenLine,
  Search,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export type ChatCommand = {
  name: string;
  hint: string;
  icon: LucideIcon;
  text: string;
  search?: boolean;
};

/** Typing "/" in the box offers these. Each one fills the box with a real prompt to finish. */
export const CHAT_COMMANDS: ChatCommand[] = [
  {
    name: "explain",
    hint: "Explain something simply",
    icon: BookOpen,
    text: "Explain this in simple words, with one real example: ",
  },
  {
    name: "page",
    hint: "Make a page with a live preview",
    icon: Code2,
    text: "Build a complete single-file HTML page with its own CSS and JavaScript, ready to preview: ",
  },
  {
    name: "fix",
    hint: "Find the bug in some code",
    icon: Bug,
    text: "Find the problem in this code, fix it, and tell me the cause:\n\n",
  },
  {
    name: "diagram",
    hint: "Draw a diagram",
    icon: Workflow,
    text: "Draw a mermaid diagram that shows: ",
  },
  {
    name: "summarize",
    hint: "Shorten a text or file",
    icon: FileText,
    text: "Summarize this in a few bullet points, then give the main takeaway:\n\n",
  },
  {
    name: "write",
    hint: "Write an email, post or letter",
    icon: PenLine,
    text: "Write a clear, friendly message about: ",
  },
  {
    name: "translate",
    hint: "Translate a text",
    icon: Languages,
    text: "Translate this into English, French and Kinyarwanda:\n\n",
  },
  {
    name: "quiz",
    hint: "Test yourself, one question at a time",
    icon: GraduationCap,
    text: "Quiz me one question at a time, wait for my answer, then correct me. Topic: ",
  },
  {
    name: "plan",
    hint: "Turn a goal into steps",
    icon: ListChecks,
    text: "Turn this goal into a practical step-by-step plan with a checklist: ",
  },
  { name: "search", hint: "Look something up online", icon: Search, text: "", search: true },
];

export const CHAT_STARTERS: { title: string; text: string; icon: LucideIcon; search?: boolean }[] =
  [
    {
      title: "Build a page",
      text: "Build a single-file HTML landing page for a coffee shop in Kigali, with a menu and an order button",
      icon: Code2,
    },
    {
      title: "Learn something",
      text: "Teach me how APIs work, with a simple example I can try",
      icon: GraduationCap,
    },
    {
      title: "Search the web",
      text: "What are the most important web development updates this month?",
      icon: Search,
      search: true,
    },
    {
      title: "Draw a diagram",
      text: "Draw a mermaid diagram of how a user signs in to a website",
      icon: Workflow,
    },
  ];

/** One-tap replies under the newest answer. */
export function followUps(answer: string): string[] {
  const code = /```/.test(answer);
  if (/```(?:html|jsx|tsx|react|svg)/i.test(answer))
    return ["Improve the design", "Make it work well on phones", "Explain the code step by step"];
  if (code)
    return ["Explain the code step by step", "Show me how to run it", "What could go wrong?"];
  if (answer.length > 900)
    return ["Summarize that in 3 points", "Give me a real example", "What should I do first?"];
  return ["Tell me more", "Give me a real example", "Explain it more simply"];
}
