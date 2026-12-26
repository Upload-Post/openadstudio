"""
OpenAdStudio's local voice: the owner's own voice, cloned on this Mac, free and private.

Run by server/localvoice.mjs with the Python of the voice's own virtual environment (OpenAdStudio's data folder,
voice/venv), as `python ming.py <command>`, with one JSON request on stdin. Every answer is one JSON object per line
on stdout; the last one is the result (`ok` true or false). Whatever the libraries print goes to stderr.

Commands:
  check       { models: [repo] }                        mlx-audio's version, and which models are on disk
  download    { models: [repo] }                        fetches the models into the Hugging Face cache
  transcribe  { asr, audio, lang? }                     the words said in a short recording (the reference)
  say         { model, aligner, ref_audio, ref_text, lang, items: [{ text, seed, out, min_seconds, max_seconds }] }
              each line said in the reference's voice, written as a WAV at `out`, with its words timed by the
              forced aligner (`words`: [{ text, start, end }], seconds), or `error` for a line that failed twice

Nothing goes on the network but `download`: the others are run with HF_HUB_OFFLINE set.
"""

import json
import sys
import time

# Ming-3.0 says these; the aligner and the recogniser name them in English.
LANGUAGES = {"en": "English", "es": "Spanish", "de": "German", "fr": "French", "ko": "Korean", "ja": "Japanese", "zh": "Chinese"}

ANSWER = sys.stdout
# Libraries print as they load: only the answers go to the real stdout.
sys.stdout = sys.stderr


def answer(value):
    ANSWER.write(json.dumps(value, ensure_ascii=False) + "\n")
    ANSWER.flush()


def check(request):
    import importlib.metadata

    import mlx_audio.stt  # noqa: F401  (importable is what is checked)
    import mlx_audio.tts  # noqa: F401
    from mlx_audio.utils import get_model_path

    # The files mlx-audio itself loads a model from (its own patterns, not the whole repository), from the cache only:
    # localvoice.mjs runs this with HF_HUB_OFFLINE set.
    models = {}
    for repo in request.get("models", []):
        try:
            get_model_path(repo)
            models[repo] = True
        except Exception:  # noqa: BLE001
            models[repo] = False
    return {"ok": True, "mlx_audio": importlib.metadata.version("mlx-audio"), "models": models}


def download(request):
    from mlx_audio.utils import get_model_path

    for repo in request.get("models", []):
        answer({"downloading": repo})
        get_model_path(repo)
        answer({"downloaded": repo})
    return {"ok": True}


def transcribe(request):
    from mlx_audio.stt import load

    model = load(request["asr"])
    language = LANGUAGES.get(request.get("lang") or "")
    result = model.generate(request["audio"], language=language) if language else model.generate(request["audio"])
    return {"ok": True, "text": " ".join(str(result.text).split()), "language": getattr(result, "language", None)}


def say(request):
    import mlx.core as mx
    from mlx_audio.audio_io import write
    from mlx_audio.stt import load as load_stt
    from mlx_audio.tts import load as load_tts

    started = time.time()
    model = load_tts(request["model"], strict=True)
    loaded = time.time() - started
    lang = request.get("lang") or "en"
    results = []
    for item in request["items"]:
        text = item["text"]
        low = float(item.get("min_seconds") or 0)
        high = float(item.get("max_seconds") or 0)
        seed = int(item.get("seed", 42))
        done = None
        tried = []
        # One more seed when a take comes out far too short or too long for its words (a reference it cannot
        # follow says a second of sound); then the line fails with what was heard.
        for attempt_seed in (seed, seed + 1000):
            mx.random.seed(attempt_seed)
            began = time.time()
            result = next(model.generate(text, ref_audio=request["ref_audio"], ref_text=request["ref_text"], lang_code=lang, max_tokens=600))
            seconds = result.audio.shape[0] / result.sample_rate
            tried.append(round(seconds, 2))
            if seconds >= low and (not high or seconds <= high):
                write(item["out"], result.audio, result.sample_rate)
                done = {"ok": True, "seconds": round(seconds, 3), "seed": attempt_seed, "sample_rate": result.sample_rate, "took": round(time.time() - began, 2)}
                break
        if done is None:
            done = {"ok": False, "error": f"came out {' then '.join(f'{value} s' for value in tried)} long, for {low:.1f} s at the least"}
        results.append(done)

    # The words of each take, timed by the forced aligner on the sound itself; a take it cannot align keeps none.
    del model
    mx.clear_cache()
    if any(item["ok"] for item in results) and request.get("aligner"):
        try:
            aligner = load_stt(request["aligner"])
            for item, asked in zip(results, request["items"]):
                if not item["ok"]:
                    continue
                try:
                    aligned = aligner.generate(audio=asked["out"], text=asked["text"], language=LANGUAGES.get(lang, "English"))
                    item["words"] = [{"text": span.text, "start": float(span.start_time), "end": float(span.end_time)} for span in aligned]
                except Exception as error:  # noqa: BLE001
                    item["align_error"] = str(error)[:300]
        except Exception as error:  # noqa: BLE001
            for item in results:
                item["align_error"] = str(error)[:300]
    return {"ok": True, "items": results, "load_seconds": round(loaded, 2), "seconds": round(time.time() - started, 2)}


COMMANDS = {"check": check, "download": download, "transcribe": transcribe, "say": say}


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command not in COMMANDS:
        answer({"ok": False, "error": f"unknown command {command!r}"})
        return 2
    try:
        raw = sys.stdin.read()
        request = json.loads(raw) if raw.strip() else {}
        answer(COMMANDS[command](request))
        return 0
    except Exception as error:  # noqa: BLE001
        answer({"ok": False, "error": f"{type(error).__name__}: {error}"[:600]})
        return 1


if __name__ == "__main__":
    sys.exit(main())
