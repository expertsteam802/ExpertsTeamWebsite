/** The coding path: listed on /learn and opened at /learn/lesson/:id. */
export const CODING_LESSONS = [
  {
    id: "1",
    title: "How code actually runs",
    summary: "Understand programs, instructions and the tools used to write code.",
    concept: "A program is a set of instructions. The browser reads HTML to understand the page structure, CSS to style it, and JavaScript to make it interactive. The browser executes JavaScript statements in order, while events let your code respond to user actions.",
    example: `const message = "Hello, ExpertsTeam";
console.log(message);

const button = document.querySelector("button");
button?.addEventListener("click", () => {
  console.log("The button was clicked!");
});`,
    task: "Create a button in the code workspace. When it is clicked, change a paragraph to say that your first program is running.",
    takeaway: "Write a small instruction, run it, observe the result, then improve it. Debugging is part of programming.",
  },
  {
    id: "2",
    title: "Variables and data",
    summary: "Store and work with numbers, text, true/false values and lists.",
    concept: "Variables give names to values. Use const when you do not reassign a variable and let when its value needs to change. Common data types include strings, numbers, booleans, arrays and objects.",
    example: `const learner = "Chris";
let completedLessons = 1;
const isLearning = true;
const topics = ["HTML", "CSS", "JavaScript"];

completedLessons += 1;
console.log(learner, completedLessons, isLearning, topics);`,
    task: "Create variables for your name, your current lesson number and three technologies you want to explore. Display them on the page.",
    takeaway: "Choose clear variable names and the simplest data type that represents the information.",
  },
  {
    id: "3",
    title: "Logic and loops",
    summary: "Make decisions with conditions and repeat work with loops.",
    concept: "Conditional statements run different code depending on a condition. Loops repeat a block of code. A for loop is useful when you know how many times to repeat; for...of is useful when processing each item in a list.",
    example: `const scores = [72, 88, 45, 96];

for (const score of scores) {
  if (score >= 80) {
    console.log(score + " — great work");
  } else if (score >= 50) {
    console.log(score + " — keep practising");
  } else {
    console.log(score + " — review this topic");
  }
}`,
    task: "Create a list of five scores and display whether each score is a pass or needs more practice.",
    takeaway: "Check boundary cases and make sure every possible condition has a sensible outcome.",
  },
  {
    id: "4",
    title: "Functions and reuse",
    summary: "Package repeated work into reusable, understandable functions.",
    concept: "A function is a reusable block of code. It can receive inputs called parameters and send a result back with return. Small functions are easier to test and combine.",
    example: `function calculateTotal(price, quantity) {
  return price * quantity;
}

function formatMoney(amount) {
  return "$" + amount.toFixed(2);
}

const total = calculateTotal(4.5, 3);
console.log(formatMoney(total));`,
    task: "Write a function that converts a temperature from Celsius to Fahrenheit, then show the result for three temperatures.",
    takeaway: "Give functions one clear responsibility, name them by what they do, and return values instead of relying on hidden side effects.",
  },
  {
    id: "5",
    title: "Build a real web app",
    summary: "Combine HTML structure, CSS design and JavaScript interaction.",
    concept: "HTML describes content and semantic structure. CSS controls layout, spacing, typography and responsive behaviour. JavaScript handles events and updates the page. A useful app starts with a small working feature before adding complexity.",
    example: `const form = document.querySelector("form");
const input = document.querySelector("input");
const list = document.querySelector("ul");

form?.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = input?.value.trim();
  if (!value || !list) return;

  const item = document.createElement("li");
  item.textContent = value;
  list.append(item);
  if (input) input.value = "";
});`,
    task: "Build a small task list with an input, an Add button and a visible list. Make it comfortable to use on a phone.",
    takeaway: "Keep structure, styling and behaviour understandable. Test keyboard use and small screens as well as desktop.",
  },
  {
    id: "6",
    title: "Databases and the web",
    summary: "Explore how apps communicate with servers, APIs and databases.",
    concept: "A browser sends requests to a server using HTTP. An API defines how the client and server exchange data. A database stores information so it can be retrieved later. Authentication identifies a user, while authorization decides what that user is allowed to do.",
    example: `async function loadPosts() {
  const response = await fetch("/api/posts");

  if (!response.ok) {
    throw new Error("Could not load posts");
  }

  const posts = await response.json();
  console.log(posts);
}

loadPosts().catch((error) => console.error(error));`,
    task: "Sketch a simple notes app: decide what fields each note needs, who owns each note, and which operations a signed-in user should be allowed to perform.",
    takeaway: "Never trust browser input for permissions. Enforce access rules on the server and database, and keep secrets out of frontend code.",
  },
] as const;
