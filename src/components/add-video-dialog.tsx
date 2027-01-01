import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Youtube } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { parseYouTubeId } from "@/lib/youtube";

type Props = {
  category: string;
  triggerLabel?: string;
};

export function AddVideoDialog({ category, triggerLabel = "Add a YouTube video" }: Props) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [link, setLink] = useState("");
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [enableCodeWorkspace, setEnableCodeWorkspace] = useState(false);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in to add a video.");
      if (!rightsConfirmed)
        throw new Error("Confirm that you own or have permission to share this video.");
      if (title.trim().length < 2) throw new Error("Give the video a title.");
      const youtubeId = parseYouTubeId(link);
      if (!youtubeId) throw new Error("Paste the full YouTube share link (not just an id).");
      if (thumbnailUrl.trim()) {
        let parsedThumbnail: URL;
        try {
          parsedThumbnail = new URL(thumbnailUrl.trim());
        } catch {
          throw new Error("Enter a valid thumbnail URL.");
        }
        if (parsedThumbnail.protocol !== "https:")
          throw new Error("Thumbnail URLs must use HTTPS.");
      }

      const { error } = await supabase.from("videos").insert({
        user_id: user.id,
        title: title.trim().slice(0, 140),
        description: description.trim().slice(0, 1000) || null,
        youtube_url: link.trim(),
        youtube_id: youtubeId,
        thumbnail_url: thumbnailUrl.trim() || null,
        category,
        enable_code_workspace: category === "lesson" && enableCodeWorkspace,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Video added");
      setTitle("");
      setDescription("");
      setLink("");
      setThumbnailUrl("");
      setRightsConfirmed(false);
      setEnableCodeWorkspace(false);
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  if (!user) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next);
      if (!next) setRightsConfirmed(false);
    }}>
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Youtube className="mr-2 h-4 w-4" /> {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a video</DialogTitle>
          <DialogDescription>
            Paste the YouTube share link — we read the id from it so there are no typos.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="video-link">YouTube link</Label>
            <Input
              id="video-link"
              placeholder="https://www.youtube.com/watch?v=..."
              value={link}
              onChange={(event) => setLink(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="video-thumbnail">Custom thumbnail URL (optional)</Label>
            <Input
              id="video-thumbnail"
              type="url"
              placeholder="https://example.com/video-cover.jpg"
              value={thumbnailUrl}
              onChange={(event) => setThumbnailUrl(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="video-title">Title</Label>
            <Input
              id="video-title"
              maxLength={140}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="video-description">Description</Label>
            <Textarea
              id="video-description"
              maxLength={1000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {category === "lesson" && (
            <label className="flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/[0.04] p-3 text-sm leading-6">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={enableCodeWorkspace} onChange={(event) => setEnableCodeWorkspace(event.target.checked)} disabled={mutation.isPending} />
              <span><span className="block font-semibold">Enable interactive coding workspace</span><span className="block text-xs text-muted-foreground">Adds a floating HTML/CSS/JavaScript editor, live preview and browser terminal to this video’s player page.</span></span>
            </label>
          )}
          <label className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0 accent-primary"
              checked={rightsConfirmed}
              onChange={(event) => setRightsConfirmed(event.target.checked)}
              disabled={mutation.isPending}
            />
            <span>
              I own this video or have permission to share it. It does not infringe copyright,
              contain unlawful material or promote harmful activity.
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button onClick={() => mutation.mutate()} disabled={mutation.isPending || !rightsConfirmed}>
            {mutation.isPending ? "Saving…" : "Publish video"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
