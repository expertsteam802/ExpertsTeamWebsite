import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { confirmDialog } from "@/components/studio/studio-dialogs";
import { toSpeakableText } from "@/lib/chat-format";

type SpeechRecognitionAlternativeLike = { transcript: string };
type SpeechRecognitionResultLike = ArrayLike<SpeechRecognitionAlternativeLike> & {
  isFinal: boolean;
};
type SpeechRecognitionResultEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};
type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  processLocally?: boolean;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onstart?: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type BrowserSpeechRecognitionConstructor = (new () => BrowserSpeechRecognition) & {
  available?: (options: {
    langs: string[];
    processLocally: true;
    quality?: "dictation";
  }) => Promise<string>;
  install?: (options: {
    langs: string[];
    processLocally: true;
    quality?: "dictation";
  }) => Promise<boolean>;
};

/** Voice typing, spoken conversation and read-aloud for the chat page. */
export function useChatVoice({
  getInput,
  setInput,
  onSend,
}: {
  getInput: () => string;
  setInput: (value: string) => void;
  onSend: (prompt: string) => void;
}) {
  const [isListening, setIsListening] = useState(false);
  const [isVoiceMode, setIsVoiceMode] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const speakTokenRef = useRef<{ id: string } | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceLocalPreparingRef = useRef(false);
  const voiceModeRef = useRef(false);
  const voiceTranscriptRef = useRef("");
  const voiceInputBaseRef = useRef("");
  const sendRef = useRef(onSend);
  sendRef.current = onSend;
  const voicePauseTimerRef = useRef<number | null>(null);
  const voiceSpeechQueueRef = useRef<string[]>([]);
  const voiceSpeechBufferRef = useRef("");
  const voiceStreamFinishedRef = useRef(false);
  const voiceSpeechActiveRef = useRef(false);
  const voiceCaptureSuppressedRef = useRef(false);
  const voiceGeneratingRef = useRef(false);

  useEffect(
    () => () => {
      voiceModeRef.current = false;
      speakTokenRef.current = null;
      recognitionRef.current?.stop();
      if (voicePauseTimerRef.current !== null) window.clearTimeout(voicePauseTimerRef.current);
      voiceSpeechQueueRef.current = [];
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    },
    [],
  );

  function getExpertAiVoice() {
    const voices = window.speechSynthesis.getVoices();
    const language = (navigator.language || "en-US").toLowerCase().split("-")[0] ?? "en";
    const matching = voices.filter((voice) => voice.lang.toLowerCase().startsWith(language));
    const pool = matching.length ? matching : voices;
    return pool.slice().sort((left, right) => {
      const score = (voice: SpeechSynthesisVoice) =>
        (voice.default ? -3 : 0) +
        (/natural|neural|premium|enhanced/i.test(voice.name) ? 5 : 0) +
        (/google|microsoft|samantha|aria/i.test(voice.name) ? 2 : 0) +
        (voice.localService ? 1 : 0);
      return score(right) - score(left);
    })[0];
  }

  function drainVoiceSpeechQueue() {
    if (!voiceModeRef.current || voiceSpeechActiveRef.current || !("speechSynthesis" in window))
      return;
    const next = voiceSpeechQueueRef.current.shift();
    if (!next) {
      if (voiceStreamFinishedRef.current) {
        setIsSpeaking(false);
        // Give the output device and speech engine time to go silent before
        // reopening recognition, preventing the final syllables feeding back.
        window.setTimeout(() => {
          if (
            voiceModeRef.current &&
            !window.speechSynthesis.speaking &&
            !voiceSpeechActiveRef.current &&
            voiceSpeechQueueRef.current.length === 0 &&
            !voiceGeneratingRef.current
          ) {
            voiceTranscriptRef.current = "";
            voiceCaptureSuppressedRef.current = false;
            beginVoiceCapture();
          }
        }, 1000);
      }
      return;
    }
    const utterance = new SpeechSynthesisUtterance(next);
    const voice = getExpertAiVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = navigator.language || "en-US";
    }
    // Expert Intelligence Signature: a slightly warmer, lower and quicker delivery than
    // the browser's default narrator, while staying clear at conversational speed.
    utterance.pitch = 0.86;
    utterance.rate = 1.08;
    utterance.onstart = () => {
      voiceSpeechActiveRef.current = true;
      setIsSpeaking(true);
    };
    utterance.onend = () => {
      voiceSpeechActiveRef.current = false;
      if (voiceSpeechQueueRef.current.length) drainVoiceSpeechQueue();
      else if (voiceStreamFinishedRef.current) {
        drainVoiceSpeechQueue();
      } else {
        setIsSpeaking(false);
      }
    };
    utterance.onerror = (event) => {
      voiceSpeechActiveRef.current = false;
      setIsSpeaking(false);
      if (event.error !== "canceled" && event.error !== "interrupted") {
        stopVoiceConversation(
          "The Expert Intelligence voice playback was interrupted. You can restart voice chat.",
        );
      }
    };
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(utterance);
  }

  function enqueueVoiceStreamText(text: string, flush = false) {
    if (!voiceModeRef.current || !("speechSynthesis" in window)) return;
    // Stop any lingering recognition before the first spoken chunk.
    if (text && recognitionRef.current && !voiceSpeechActiveRef.current) {
      voiceCaptureSuppressedRef.current = true;
      const activeRecognition = recognitionRef.current;
      recognitionRef.current = null;
      voiceTranscriptRef.current = "";
      activeRecognition.stop();
      setIsListening(false);
    }
    voiceSpeechBufferRef.current += text;
    // Speak completed sentences immediately; for long unpunctuated output,
    // release a short phrase at a nearby word boundary instead of waiting.
    while (voiceSpeechBufferRef.current.trim()) {
      // Code is shown, not spoken. Wait for the closing fence before going on.
      const fence = voiceSpeechBufferRef.current.indexOf("```");
      if (fence === 0) {
        const close = voiceSpeechBufferRef.current.indexOf("```", 3);
        if (close < 0) {
          if (flush) voiceSpeechBufferRef.current = "";
          break;
        }
        voiceSpeechBufferRef.current = voiceSpeechBufferRef.current.slice(close + 3);
        voiceSpeechQueueRef.current.push("The code is in the chat.");
        continue;
      }
      const sentence = voiceSpeechBufferRef.current.match(/^[\s\S]*?[.!?](?:["')\]]*)\s+/);
      let cut = sentence?.[0].length ?? 0;
      if (!cut && voiceSpeechBufferRef.current.length >= 64) {
        const boundary = voiceSpeechBufferRef.current.lastIndexOf(" ", 60);
        if (boundary >= 48) cut = boundary + 1;
      }
      if (!cut && flush) cut = voiceSpeechBufferRef.current.length;
      if (fence > 0) cut = cut ? Math.min(cut, fence) : fence;
      if (!cut) break;
      const phrase = toSpeakableText(voiceSpeechBufferRef.current.slice(0, cut));
      voiceSpeechBufferRef.current = voiceSpeechBufferRef.current.slice(cut);
      if (phrase) voiceSpeechQueueRef.current.push(phrase);
    }
    drainVoiceSpeechQueue();
  }

  function finishVoiceStream() {
    if (!voiceModeRef.current) return;
    enqueueVoiceStreamText("", true);
    voiceStreamFinishedRef.current = true;
    drainVoiceSpeechQueue();
  }

  function getSpeechRecognitionConstructor() {
    const speechWindow = window as Window & {
      SpeechRecognition?: BrowserSpeechRecognitionConstructor;
      webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
    };
    return speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
  }

  async function prepareOnDeviceSpeechRecognition(
    SpeechRecognitionApi: BrowserSpeechRecognitionConstructor,
  ): Promise<boolean> {
    if (!SpeechRecognitionApi.available || !SpeechRecognitionApi.install) return false;
    const language = navigator.language || "en-US";
    const options = {
      langs: [language],
      processLocally: true as const,
      quality: "dictation" as const,
    };
    try {
      const availability = await SpeechRecognitionApi.available(options);
      if (availability === "available") return true;
      if (availability === "downloadable" || availability === "downloading") {
        toast.message(
          "Preparing private, on-device speech recognition. The language pack downloads once.",
        );
        const installed = await SpeechRecognitionApi.install(options);
        if (installed) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  /** Private on-device recognition first; the browser's own service only after the person agrees. */
  async function chooseRecognition(
    SpeechRecognitionApi: BrowserSpeechRecognitionConstructor,
  ): Promise<"device" | "browser" | null> {
    if (await prepareOnDeviceSpeechRecognition(SpeechRecognitionApi)) return "device";
    const consentKey = "experts-team:browser-speech-allowed";
    try {
      if (window.localStorage.getItem(consentKey) === "1") return "browser";
    } catch {
      /* Ask again below. */
    }
    const allowed = await confirmDialog({
      title: "Use your browser's speech service?",
      description:
        "This device cannot turn speech into text by itself. Your browser can, but it may send the sound to its maker's servers.",
      action: "Use it",
    });
    if (!allowed) return null;
    try {
      window.localStorage.setItem(consentKey, "1");
    } catch {
      /* Allowed for this turn only. */
    }
    return "browser";
  }

  function stopVoiceConversation(message?: string) {
    voiceModeRef.current = false;
    setIsVoiceMode(false);
    if (voicePauseTimerRef.current !== null) {
      window.clearTimeout(voicePauseTimerRef.current);
      voicePauseTimerRef.current = null;
    }
    const activeRecognition = recognitionRef.current;
    recognitionRef.current = null;
    activeRecognition?.stop();
    voiceTranscriptRef.current = "";
    setIsListening(false);
    setIsSpeaking(false);
    voiceSpeechQueueRef.current = [];
    voiceSpeechBufferRef.current = "";
    voiceStreamFinishedRef.current = true;
    voiceSpeechActiveRef.current = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (message) toast.message(message);
  }

  async function beginVoiceCapture() {
    // Never reopen the microphone while Expert Intelligence audio is playing or queued.
    if (
      !voiceModeRef.current ||
      recognitionRef.current ||
      voiceGeneratingRef.current ||
      voiceCaptureSuppressedRef.current ||
      voiceSpeechActiveRef.current ||
      voiceSpeechQueueRef.current.length > 0 ||
      ("speechSynthesis" in window && window.speechSynthesis.speaking)
    )
      return;
    const SpeechRecognitionApi = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionApi) {
      stopVoiceConversation();
      toast.error(
        "This browser does not support speech recognition. Text chat is still available.",
      );
      return;
    }
    if (voiceLocalPreparingRef.current) return;
    voiceLocalPreparingRef.current = true;
    const engine = await chooseRecognition(SpeechRecognitionApi);
    voiceLocalPreparingRef.current = false;
    if (!engine) {
      stopVoiceConversation();
      return;
    }
    if (!voiceModeRef.current) return;
    const recognition = new SpeechRecognitionApi();
    if (engine === "device") recognition.processLocally = true;
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.onstart = () => setIsListening(true);
    recognition.onresult = (event) => {
      // Ignore acoustic echo if the browser delivers a late mic event during TTS.
      if (
        voiceSpeechActiveRef.current ||
        ("speechSynthesis" in window && window.speechSynthesis.speaking)
      )
        return;
      let finalTranscript = "";
      let interimTranscript = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result) continue;
        const transcript = result[0]?.transcript?.trim();
        if (!transcript) continue;
        if (result.isFinal) finalTranscript += (finalTranscript ? " " : "") + transcript;
        else interimTranscript += (interimTranscript ? " " : "") + transcript;
      }
      if (finalTranscript) {
        voiceTranscriptRef.current = (voiceTranscriptRef.current + " " + finalTranscript).trim();
        setInput(voiceTranscriptRef.current);
        // End the current listening turn after a natural pause, not after every browser phrase.
        if (voicePauseTimerRef.current !== null) window.clearTimeout(voicePauseTimerRef.current);
        voicePauseTimerRef.current = window.setTimeout(() => {
          voicePauseTimerRef.current = null;
          if (voiceModeRef.current && !voiceGeneratingRef.current) recognitionRef.current?.stop();
        }, 1250);
      } else if (interimTranscript) {
        setInput((voiceTranscriptRef.current + " " + interimTranscript).trim());
      }
    };
    recognition.onerror = (event) => {
      setIsListening(false);
      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed" ||
        event.error === "audio-capture"
      ) {
        stopVoiceConversation();
        toast.error(
          event.error === "audio-capture"
            ? "No microphone was detected. Connect or enable a microphone and try again."
            : "Microphone access was blocked. Allow microphone access for this site in your browser settings.",
        );
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        toast.error("Voice recognition error: " + event.error);
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (voicePauseTimerRef.current !== null) {
        window.clearTimeout(voicePauseTimerRef.current);
        voicePauseTimerRef.current = null;
      }
      setIsListening(false);
      if (!voiceModeRef.current || voiceCaptureSuppressedRef.current || voiceGeneratingRef.current)
        return;
      // Speech recognition can end as playback starts. Discard anything captured
      // during playback instead of sending Expert Intelligence's own spoken words back to it.
      if (
        voiceSpeechActiveRef.current ||
        ("speechSynthesis" in window && window.speechSynthesis.speaking)
      ) {
        voiceTranscriptRef.current = "";
        return;
      }
      const transcript = voiceTranscriptRef.current.trim();
      if (transcript) {
        voiceTranscriptRef.current = "";
        setInput("");
        sendRef.current(transcript);
      } else {
        window.setTimeout(() => {
          if (
            voiceModeRef.current &&
            !voiceCaptureSuppressedRef.current &&
            !voiceGeneratingRef.current
          )
            beginVoiceCapture();
        }, 500);
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      window.setTimeout(() => {
        if (voiceModeRef.current) beginVoiceCapture();
      }, 700);
    }
  }

  function toggleVoiceMode() {
    if (voiceModeRef.current) {
      stopVoiceConversation("Voice conversation stopped.");
      return;
    }
    if (voiceGeneratingRef.current) {
      toast.message("Wait for the current AI response to finish before starting voice chat.");
      return;
    }
    if (!getSpeechRecognitionConstructor()) {
      toast.error(
        "This browser does not support speech recognition. Text chat is still available.",
      );
      return;
    }
    voiceTranscriptRef.current = "";
    voiceCaptureSuppressedRef.current = false;
    voiceModeRef.current = true;
    setIsVoiceMode(true);
    beginVoiceCapture();
  }

  async function startVoiceInput() {
    if (recognitionRef.current) {
      const activeRecognition = recognitionRef.current;
      recognitionRef.current = null;
      activeRecognition.stop();
      setIsListening(false);
      return;
    }
    const SpeechRecognitionApi = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionApi) {
      toast.error(
        "This browser does not support speech recognition. Text input is still available.",
      );
      return;
    }
    if (voiceLocalPreparingRef.current) return;
    voiceLocalPreparingRef.current = true;
    const engine = await chooseRecognition(SpeechRecognitionApi);
    voiceLocalPreparingRef.current = false;
    if (!engine) return;
    const recognition = new SpeechRecognitionApi();
    if (engine === "device") recognition.processLocally = true;
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    voiceInputBaseRef.current = getInput().trim();
    recognition.onstart = () => setIsListening(true);
    recognition.onresult = (event) => {
      const finalParts: string[] = [];
      const interimParts: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result) continue;
        const transcript = result[0]?.transcript?.trim();
        if (!transcript) continue;
        (result.isFinal ? finalParts : interimParts).push(transcript);
      }
      const recognized = [...finalParts, ...interimParts].join(" ").trim();
      if (recognized) {
        const base = voiceInputBaseRef.current;
        setInput((base ? base + " " : "") + recognized);
      }
    };
    recognition.onerror = (event) => {
      setIsListening(false);
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (event.error !== "no-speech" && event.error !== "aborted") {
        toast.error(
          event.error === "not-allowed" || event.error === "service-not-allowed"
            ? "Microphone access was blocked. Allow microphone access for this site in browser settings."
            : event.error === "audio-capture"
              ? "No microphone was detected. Connect or enable a microphone and try again."
              : "Voice typing error: " + event.error,
        );
      }
    };
    recognition.onend = () => {
      setIsListening(false);
      if (recognitionRef.current === recognition) recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      toast.error("Could not start voice typing. Check microphone permissions and try again.");
    }
  }

  function speak(id: string, content: string) {
    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      toast.error("Read aloud is not supported in this browser.");
      return;
    }
    if (voiceModeRef.current) {
      toast.message("Stop the voice conversation first.");
      return;
    }
    const reading = speakTokenRef.current;
    speakTokenRef.current = null;
    window.speechSynthesis.cancel();
    setSpeakingId(null);
    if (reading?.id === id) return;
    const text = toSpeakableText(content);
    if (!text) return;
    // Browsers cut off very long speech, so read it in short pieces.
    const pieces = text.match(/[^.!?]{1,220}(?:[.!?]+|\s|$)/g) ?? [text];
    const token = { id };
    speakTokenRef.current = token;
    setSpeakingId(id);
    const voice = getExpertAiVoice();
    const next = () => {
      if (speakTokenRef.current !== token) return;
      const piece = pieces.shift();
      if (!piece) {
        speakTokenRef.current = null;
        setSpeakingId(null);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(piece);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      utterance.onend = next;
      utterance.onerror = (event) => {
        if (speakTokenRef.current !== token) return;
        speakTokenRef.current = null;
        setSpeakingId(null);
        if (event.error !== "canceled" && event.error !== "interrupted")
          toast.error("Could not play this answer aloud.");
      };
      window.speechSynthesis.speak(utterance);
    };
    window.speechSynthesis.resume();
    next();
  }

  function resetSpeech() {
    voiceSpeechQueueRef.current = [];
    voiceSpeechBufferRef.current = "";
    voiceSpeechActiveRef.current = false;
    setIsSpeaking(false);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  return {
    isListening,
    isVoiceMode,
    isSpeaking,
    speakingId,
    toggleVoiceMode,
    startVoiceInput,
    speak,
    onAnswerStart() {
      voiceGeneratingRef.current = true;
      if (!voiceModeRef.current) return;
      resetSpeech();
      voiceStreamFinishedRef.current = false;
    },
    onAnswerText(text: string) {
      if (voiceModeRef.current) enqueueVoiceStreamText(text);
    },
    onAnswerEnd() {
      voiceGeneratingRef.current = false;
      finishVoiceStream();
    },
    onAnswerFailed() {
      voiceGeneratingRef.current = false;
      if (!voiceModeRef.current) return;
      resetSpeech();
      voiceStreamFinishedRef.current = true;
      voiceCaptureSuppressedRef.current = false;
      window.setTimeout(() => {
        if (voiceModeRef.current) void beginVoiceCapture();
      }, 900);
    },
  };
}
