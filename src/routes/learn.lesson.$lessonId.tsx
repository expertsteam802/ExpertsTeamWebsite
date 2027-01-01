import { appUrl, APP_URL } from "@/lib/app-url";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, Lightbulb } from "lucide-react";

import { LearningCodePlayground } from "@/components/learning-code-playground";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CODING_LESSONS as lessons } from "@/lib/coding-lessons";

export const Route = createFileRoute("/learn/lesson/$lessonId")({
  head: ({ params }) => ({
    meta: [
      { title: "Developer Tutorial | ExpertsTeam Technologies" },
      { name: "description", content: "A practical step-by-step coding lesson with examples and a live HTML, CSS and JavaScript workspace." },
      { name: "robots", content: "index, follow" },
    ],
    links: [{ rel: "canonical", href: appUrl(`/learn/lesson/${params.lessonId}`) }],
  }),
  component: CodingLessonPage,
});

function CodingLessonPage() {
  const { lessonId } = Route.useParams();
  const lesson = lessons.find((item) => item.id === lessonId);
  const index = lesson ? lessons.findIndex((item) => item.id === lesson.id) : -1;
  const previous = index > 0 ? lessons[index - 1] : null;
  const next = index >= 0 && index < lessons.length - 1 ? lessons[index + 1] : null;

  if (!lesson) {
    return (
      <PageShell>
        <main className="mx-auto max-w-4xl px-4 py-16">
          <Card className="p-8 text-center">
            <h1 className="text-2xl font-bold">Lesson not found</h1>
            <p className="mt-2 text-sm text-muted-foreground">Choose a developer tutorial from ExpertsTeam Technologies.</p>
            <Button asChild className="mt-5"><a href="/learn?tab=lessons">Back to resources</a></Button>
          </Card>
        </main>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
        <a href="/learn?tab=lessons" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> All developer tutorials
        </a>
        <header className="mb-8">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Coding path · Lesson {lesson.id} of {lessons.length}</p>
          <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{lesson.title}</h1>
          <p className="mt-3 max-w-3xl text-muted-foreground">{lesson.summary}</p>
        </header>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-5">
            <Card className="flex flex-col gap-3 p-5 sm:p-6">
              <div className="flex items-center gap-2"><BookOpen className="h-5 w-5 text-primary" /><h2 className="font-semibold">Understand the idea</h2></div>
              <p className="text-sm leading-7 text-muted-foreground">{lesson.concept}</p>
            </Card>
            <Card className="flex flex-col gap-3 p-5 sm:p-6">
              <h2 className="font-semibold">Example code</h2>
              <pre className="overflow-x-auto rounded-xl bg-[#0b1220] p-4 text-xs leading-6 text-slate-100"><code>{lesson.example}</code></pre>
            </Card>
            <Card className="flex flex-col gap-3 p-5 sm:p-6">
              <div className="flex items-center gap-2"><Lightbulb className="h-5 w-5 text-amber-500" /><h2 className="font-semibold">Try it yourself</h2></div>
              <p className="text-sm leading-7 text-muted-foreground">{lesson.task}</p>
              <LearningCodePlayground
                key={lesson.id}
                floating={false}
                workspaceId={`lesson-${lesson.id}`}
                initialJs={lesson.example}
                {...(lesson.id === "5" ? { initialHtml: `<main class="card">
  <h1>My task list</h1>
  <form><label for="task">New task</label><input id="task" name="task" placeholder="What needs doing?" /><button type="submit">Add task</button></form>
  <ul aria-live="polite"></ul>
</main>` } : {})}
              />
            </Card>
            <Card className="flex flex-col gap-3 p-5 sm:p-6">
              <div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-emerald-500" /><h2 className="font-semibold">Remember</h2></div>
              <p className="text-sm leading-7 text-muted-foreground">{lesson.takeaway}</p>
            </Card>
          </div>
          <aside className="h-fit rounded-2xl border border-primary/20 bg-primary/[0.04] p-5 lg:sticky lg:top-24">
            <h2 className="font-semibold">Tutorial sequence</h2>
            <ol className="mt-4 space-y-2">
              {lessons.map((item) => (
                <li key={item.id}>
                  <a href={`/learn/lesson/${item.id}`} aria-current={item.id === lesson.id ? "step" : undefined} className={`block rounded-lg px-3 py-2 text-sm ${item.id === lesson.id ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}>
                    {item.id}. {item.title}
                  </a>
                </li>
              ))}
            </ol>
          </aside>
        </div>
        <nav className="mt-8 flex flex-wrap justify-between gap-3 border-t border-border pt-5">
          {previous ? <Button asChild variant="outline"><a href={`/learn/lesson/${previous.id}`}><ArrowLeft className="mr-2 h-4 w-4" /> Previous lesson</a></Button> : <span />}
          {next ? <Button asChild><a href={`/learn/lesson/${next.id}`}>Next lesson <ArrowRight className="ml-2 h-4 w-4" /></a></Button> : <Button asChild><a href="/learn?tab=lessons">Finish tutorial sequence</a></Button>}
        </nav>
      </main>
    </PageShell>
  );
}
