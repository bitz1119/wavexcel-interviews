/* eslint-disable @typescript-eslint/no-require-imports -- Node's --require preloads this isolated CommonJS fixture. */
// Replays Sarvam realtime ASR events in an isolated relay process so turn-taking can be tested
// without network access. A microphone frame's first sample selects the scripted speech.
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const originalLoad = Module._load;

const SCRIPTS = {
  // Thinking pause: an unfinished fragment the provider punctuates as if it were complete.
  1000: [
    { at: 10, event: { event: 'vad.speech_start' } },
    { at: 40, event: { event: 'transcript.partial', text: 'So, um, what I can think of good example of is' } },
    { at: 80, event: { event: 'transcript.final', text: 'So, um, what I can think of good example of is.' } },
  ],
  // The candidate resumes and finishes the thought.
  2000: [
    { at: 10, event: { event: 'vad.speech_start' } },
    { at: 300, event: { event: 'transcript.partial', text: 'um basically deadlock is when two threads' } },
    { at: 400, event: { event: 'transcript.final', text: 'um Basically deadlock is when two threads wait for each other forever.' } },
  ],
  // Voice activity with no words (a cough or a breath).
  3000: [
    { at: 10, event: { event: 'vad.speech_start' } },
  ],
};

let utteranceIdx = 0;

class FakeSarvamAsr extends EventEmitter {
  constructor() {
    super();
    const { createSarvamAsrState, parseSarvamAsrResponse } = require('../../server/sarvam-asr');
    this.state = createSarvamAsrState();
    this.parse = parseSarvamAsrResponse;
  }
  readyState = 1;
  parseMessage(data) {
    return this.parse(this.state, JSON.parse(data.toString()));
  }
  sendAudio(pcm) {
    if (pcm.length < 2) return;
    const script = SCRIPTS[pcm.readInt16LE(0)];
    if (!script) return;
    const idx = utteranceIdx++;
    for (const step of script) {
      setTimeout(() => {
        if (this.readyState !== 1) return;
        this.emit('message', Buffer.from(JSON.stringify({ ...step.event, utterance_idx: idx })));
      }, step.at);
    }
  }
  finish() {}
  close() { this.readyState = 3; }
}

let llmCalls = 0;
Module._load = function(request, parent) {
  if (parent?.filename.endsWith('/server/voice-relay.ts')) {
    if (request === './streaming-asr') return {
      asrApiKeyEnvName: () => 'SARVAM_API_KEY',
      resolveAsrProvider: () => 'sarvam',
      connectStreamingAsr: async () => new FakeSarvamAsr(),
    };
    if (request === './relay-llm') return {
      logRelayLlmStartup() {},
      callRelayLLM: (prompt, _maxTokens, signal) => {
        const call = ++llmCalls;
        const history = prompt.split('Conversation so far:')[1]?.split('Generate a')[0]?.trim() ?? '';
        console.log(`MOCK_LLM_CALL ${call} wait=${prompt.includes('[WAIT]')} history=${JSON.stringify(history)}`);
        const delay = Number(process.env.MOCK_LLM_DELAY_MS || 0);
        const reply = process.env.MOCK_LLM_REPLY || 'Got it. How would you prevent it?';
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(reply), delay);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            console.log(`MOCK_LLM_ABORTED ${call}`);
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
    };
    if (request === './volcengine-tts') return {
      ...originalLoad.apply(this, arguments),
      synthesizeSpeech: async function*() {
        yield { type: 'audio', audio: Buffer.alloc(480) };
        yield { type: 'done' };
      },
    };
  }
  return originalLoad.apply(this, arguments);
};
