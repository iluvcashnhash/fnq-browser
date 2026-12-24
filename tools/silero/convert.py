"""Makes the files of the Russian voice, which fnq-voice runs without Python.

Silero's v5_6_ru.pt gives the voice and the stress of ordinary words, RUAccent's folder gives the stress of
homographs. The layers of Silero are written out here because the original is a TorchScript package. The weights
stay the same, and check() compares the sound with the original.

Usage: convert.py v5_6_ru.pt accentuator outdir
Writes russian-*.onnx and russian-words.json, and in outdir/check what the tests of fnq-voice compare with.
"""
import gzip
import json
import math
import re
import sys
import tempfile
from pathlib import Path

import numpy as np
import torch
from torch import nn
import torch.nn.functional as F


class Block(nn.Module):
    def __init__(self, dim, hidden, heads=2):
        super().__init__()
        self.heads, self.dim = heads, dim
        self.qkv, self.out = nn.Linear(dim, 3 * dim), nn.Linear(dim, dim)
        self.conv1, self.conv2 = nn.Conv1d(dim, hidden, 9, padding=4), nn.Conv1d(hidden, dim, 1)
        self.norm1, self.norm2 = nn.LayerNorm(dim), nn.LayerNorm(dim)

    def forward(self, x):  # [1, n, dim]
        q, k, v = (t.reshape(-1, self.heads, self.dim // self.heads).transpose(0, 1) for t in self.qkv(x)[0].split(self.dim, -1))
        a = torch.softmax(q @ k.transpose(1, 2) / math.sqrt(self.dim // self.heads), -1) @ v
        x = self.norm1(x + self.out(a.transpose(0, 1).reshape(1, -1, self.dim)))
        y = x.transpose(1, 2)
        return self.norm2((y + self.conv2(torch.relu(self.conv1(y)))).transpose(1, 2))


class Place(nn.Module):
    def __init__(self, dim):
        super().__init__()
        self.register_buffer("table", torch.zeros(1, 5000, dim))

    def forward(self, x):
        return x + self.table[:, : x.shape[1]]


class Encoder(nn.Module):
    def __init__(self, dim, hidden):
        super().__init__()
        self.place, self.layers, self.norm = Place(dim), nn.ModuleList(Block(dim, hidden) for _ in range(4)), nn.LayerNorm(dim)

    def forward(self, x):
        x = self.place(x)
        for layer in self.layers:
            x = layer(x)
        return self.norm(x)


class Series(nn.Module):
    """One number for every letter: how long it is, or how high."""

    def __init__(self, kinds):
        super().__init__()
        self.letters, self.speakers, self.kinds = nn.Embedding(47, 64), nn.Embedding(5, 64), nn.Embedding(kinds, 64)
        self.register_buffer("plain", torch.zeros(64))  # no word is stressed on purpose
        self.body, self.end = Encoder(64, 64), nn.Linear(64, 1)

    def forward(self, letters, speaker, kinds):
        return self.end(self.body(self.letters(letters) + self.speakers(speaker)[:, None] + self.kinds(kinds) + self.plain))[..., 0]


class Plan(nn.Module):
    def __init__(self):
        super().__init__()
        self.length, self.pitch = Series(12), Series(6)

    def forward(self, letters, speaker, kinds):
        return self.length(letters, speaker, kinds), self.pitch(letters, speaker, kinds)


class Next(nn.Module):
    def __init__(self):
        super().__init__()
        self.deep, self.norm = nn.Conv1d(512, 512, 7, padding=3, groups=512), nn.LayerNorm(512)
        self.up, self.down, self.gamma = nn.Linear(512, 1536), nn.Linear(1536, 512), nn.Parameter(torch.ones(512))

    def forward(self, x):
        y = self.norm(self.deep(x).transpose(1, 2))
        return x + (self.gamma * self.down(F.gelu(self.up(y)))).transpose(1, 2)


SIZE, HOP = 2400, 600


class Sound(nn.Module):
    """`frames` names the letter that each frame of 12.5 ms belongs to."""

    def __init__(self):
        super().__init__()
        self.letters, self.speakers, self.encoder = nn.Embedding(47, 128), nn.Embedding(5, 128), Encoder(128, 512)
        self.pitch = nn.Conv1d(1, 128, 3, padding=1)
        self.place, self.before, self.short, self.after = Place(128), Block(128, 512), Block(128, 512), Block(128, 512)
        self.stretch, self.norm, self.mel = nn.Linear(128, 384), nn.LayerNorm(128), nn.Linear(128, 192)
        self.enter, self.enter_norm = nn.Conv1d(192, 512, 7, padding=3), nn.LayerNorm(512)
        self.nexts, self.leave_norm, self.leave = nn.ModuleList(Next() for _ in range(8)), nn.LayerNorm(512), nn.Linear(512, SIZE + 2)
        self.register_buffer("waves", torch.zeros(SIZE + 2, 1, SIZE))
        self.register_buffer("window", torch.zeros(1, 1, SIZE))
        self.register_buffer("halve", torch.zeros(1, 1, 63))

    def forward(self, letters, speaker, pitch, frames):
        x = self.encoder(self.letters(letters)) + self.speakers(speaker)[:, None] + self.pitch(pitch[:, None]).transpose(1, 2)
        x = self.before(self.place(x[:, frames]))
        n = x.shape[1]
        # Three frames become one. The original adds zeros to fill the last three.
        x = F.pad(x, (0, 0, 0, 2))[:, : (n + 2) // 3 * 3]
        third = x.reshape(1, -1, 3, 128).mean(2)
        # The original has two short layers, but passes on only the second, which gets the same input as the first.
        x = self.mel(self.norm(self.after((x + self.stretch(self.short(third)).reshape(1, -1, 128))[:, :n])))
        x = self.enter_norm(self.enter(x.transpose(1, 2)).transpose(1, 2)).transpose(1, 2)
        for block in self.nexts:
            x = block(x)
        size, turn = self.leave(self.leave_norm(x.transpose(1, 2))).transpose(1, 2).chunk(2, 1)
        size = torch.exp(size).clamp(max=100.0)
        # The inverse Fourier transform, the window and the overlap in one step.
        y = F.conv_transpose1d(torch.cat([size * torch.cos(turn), size * torch.sin(turn)], 1), self.waves, stride=HOP)
        full = F.conv_transpose1d(torch.ones_like(size[:, :1]), self.window**2, stride=HOP)
        cut = (SIZE - HOP) // 2
        y = y[:, :, cut:-cut] / full[:, :, cut:-cut]
        return F.conv1d(y, self.halve, stride=2, padding=31)[0, 0]  # 48 to 24 kHz


def fill(target, w, pairs):
    for name, source in pairs.items():
        for part in ("weight", "bias"):
            if f"{source}.{part}" in w and hasattr(getattr(target, name), part):
                getattr(getattr(target, name), part).data.copy_(w[f"{source}.{part}"])


def block(b, w, at):
    fill(b, w, {n: f"{at}.{n}" for n in ("conv1", "conv2", "norm1", "norm2")} | {"out": f"{at}.self_attn.out_proj"})
    b.qkv.weight.data.copy_(w[f"{at}.self_attn.in_proj_weight"])
    b.qkv.bias.data.copy_(w[f"{at}.self_attn.in_proj_bias"])


def place(p, w, at):
    p.table.copy_((w[f"{at}.scale"] * w[f"{at}.pe"]).transpose(0, 1))


def encoder(e, w, at):
    place(e.place, w, f"{at}.pos_encoder")
    for i, layer in enumerate(e.layers):
        block(layer, w, f"{at}.layers.{i}")
    fill(e, w, {"norm": f"{at}.norm"})


def build(w):
    plan, sound = Plan(), Sound()
    for series, at in ((plan.length, "dur_predictor.dur_pred"), (plan.pitch, "pitch_predictor.pitch_pred")):
        fill(series, w, {"letters": f"{at}.embedding", "speakers": f"{at}.speaker_embedding", "kinds": f"{at}.type_embedding", "end": f"{at}.lin"})
        series.plain.copy_(w[f"{at}.focus_embedding.weight"][0])
        encoder(series.body, w, f"{at}.transformer")
    t, d, v = "tacotron", "tacotron.decoder", "vocoder"
    fill(sound, w, {"letters": f"{t}.embedding", "speakers": f"{t}.speaker_embedding", "pitch": f"{t}.pitch_proj", "stretch": f"{d}.upsample.proj",
                    "norm": f"{d}.norm", "mel": f"{t}.lin", "enter": f"{v}.backbone.embed", "enter_norm": f"{v}.backbone.norm",
                    "leave_norm": f"{v}.backbone.final_layer_norm", "leave": f"{v}.head.out"})
    encoder(sound.encoder, w, f"{t}.encoder")
    place(sound.place, w, f"{d}.pos_encoder")
    for b, at in ((sound.before, "pre_vanilla_layers.0"), (sound.short, "shorten_layers.1"), (sound.after, "post_vanilla_layers.0")):
        block(b, w, f"{d}.{at}")
    for i, b in enumerate(sound.nexts):
        at = f"{v}.backbone.convnext.{i}"
        fill(b, w, {"deep": f"{at}.dwconv", "norm": f"{at}.norm", "up": f"{at}.pwconv1", "down": f"{at}.pwconv2"})
        b.gamma.data.copy_(w[f"{at}.gamma"])
    window = w[f"{v}.head.istft.window"].double()
    n, k = torch.arange(SIZE).double(), torch.arange(SIZE // 2 + 1).double()[:, None]
    twice = torch.full_like(k, 2.0)
    twice[0] = twice[-1] = 1.0
    angle = 2 * math.pi * k * n / SIZE
    waves = torch.cat([twice * torch.cos(angle), -twice * torch.sin(angle) * (twice > 1)]) / SIZE * window
    sound.waves.copy_(waves[:, None].float())
    sound.window.copy_(window[None, None].float())
    sound.halve.copy_(w[f"{v}.pqmf_2.H"][:1])
    return plan.eval(), sound.eval()


SILENT = [3, 5, 6, 7, 8, 9, 10, 44, 45]  # the marks among the letters


def lengths(log):
    """The rules of the original between its two halves; `russian/mod.rs` has the same ones."""
    d = np.round(np.maximum(np.exp(log) - 1, 0))
    d[0] = min(d[0], 5)
    d[-1] = min(d[-1], 7)
    d[-2] = 13
    d[-3] = min(d[-3], 13)
    return d.astype(np.int64)


def say(run_plan, run_sound, letters, speaker, kinds):
    log, pitch = run_plan(letters, speaker, kinds)
    d = lengths(log[0].copy())
    pitch = np.where((np.abs(pitch) < 0.001) | np.isin(letters, SILENT), 0, pitch).astype(np.float32)
    y = run_sound(letters, speaker, pitch, np.repeat(np.arange(len(d)), d))
    return np.tanh(y) if np.abs(y).max() > 1 else y


def export(plan, sound, out):
    letters, kinds = torch.randint(11, 40, (1, 50)), torch.zeros(1, 50, dtype=torch.long)
    speaker, frames = torch.tensor([3]), torch.arange(50).repeat_interleave(5)[:241]
    n, m = torch.export.Dim("letters", min=5, max=2000), torch.export.Dim("frames", min=30, max=5000)
    torch.onnx.export(plan, (letters, speaker, kinds), out / "russian-plan.onnx", input_names=["letters", "speaker", "kinds"], output_names=["length", "pitch"],
                      dynamic_shapes=({1: n}, None, {1: n}), opset_version=18, external_data=False)
    torch.onnx.export(sound, (letters, speaker, torch.zeros(1, 50), frames), out / "russian-sound.onnx", input_names=["letters", "speaker", "pitch", "frames"],
                      output_names=["sound"], dynamic_shapes=({1: n}, None, {1: n}, {0: m}), opset_version=18, external_data=False)


def check(package, plan, sound, out):
    import onnxruntime as ort
    files = [ort.InferenceSession(out / f"russian-{n}.onnx", providers=["CPUExecutionProvider"]) for n in ("plan", "sound")]
    run = [lambda *a, s=s: (lambda r: r if len(r) > 1 else r[0])(s.run(None, dict(zip((i.name for i in s.get_inputs()), a)))) for s in files]
    own = [lambda *a: [t.numpy() for t in plan(*map(torch.from_numpy, a))], lambda *a: sound(*map(torch.from_numpy, a)).numpy()]
    half, worst = package.packages[0], 0.0
    kinds = {"Мама мыла раму.": 0, "Ты правда приедешь завтра или опять передумаешь?": 3, "Как хорошо!": 5, "Почему он молчит?": 1,
             "Учёные давно заметили, что городские птицы поют громче лесных, а зимой почти не поют.": 0}
    for text, kind in kinds.items():
        for name, who in half.speaker_to_ids[0].items():
            want = package.apply_tts(text=text, speaker=name, sample_rate=24000).numpy()
            letters = half.preprocess_tacotron(half.accentor(text.lower()))[0].numpy()[None]
            args = letters, np.array([who]), np.full_like(letters, kind)
            for label, (a, b) in (("torch", own), ("onnx", run)):
                got = say(a, b, *args)
                if got.shape != want.shape:
                    sys.exit(f"{label} {name}: {got.shape} instead of {want.shape} for {text}")
                worst = max(worst, float(np.abs(got - want).max()))
    print("largest difference from the original:", worst)
    if worst > 0.01:
        sys.exit("too different")


class Accent(nn.Module):
    """Which vowel of a word is stressed, and which "е" is a "ё". A word is the numbers of its parts."""

    def __init__(self, net):
        super().__init__()
        self.parts = nn.Embedding(*net.embedding.weight.shape)
        self.parts.weight.data.copy_(net.embedding.weight)
        self.stress, self.yo = plain(net.stress_clf), plain(net.yo_clf)

    def forward(self, parts):
        word = self.parts(parts).mean(0, keepdim=True)
        return torch.softmax(self.stress(word), -1)[0], torch.softmax(self.yo(word), -1)[0]


def plain(layers):
    out = []
    for layer in layers.children():
        if layer.original_name == "Linear":
            out.append(nn.Linear(layer.weight.shape[1], layer.weight.shape[0]))
            out[-1].weight.data.copy_(layer.weight)
            out[-1].bias.data.copy_(layer.bias)
        elif layer.original_name == "ReLU":
            out.append(nn.ReLU())
        elif layer.original_name != "Dropout":
            sys.exit(f"unknown layer {layer.original_name}")
    return nn.Sequential(*out)


class Yo(nn.Module):
    """Chooses between two words that differ in "е" and "ё". `mark` is 1 at the sign before the word, and `word` spreads 1 over it."""

    def __init__(self, net):
        super().__init__()
        w = {k: v for k, v in net.state_dict().items()}
        at = "bert.embeddings"
        self.words = nn.Embedding(*w[f"{at}.word_embeddings.weight"].shape)
        self.words.weight.data.copy_(w[f"{at}.word_embeddings.weight"])
        self.register_buffer("place", (w[f"{at}.position_embeddings.weight"] + w[f"{at}.token_type_embeddings.weight"][:1])[None])
        self.norm = nn.LayerNorm(312, eps=1e-12)
        fill(self, w, {"norm": f"{at}.LayerNorm"})
        self.layers = nn.ModuleList(BertLayer(w, f"bert.encoder.layer.{i}") for i in range(3))
        self.choose = plain(net.homo_clf)

    def forward(self, words, mark, word):
        x = self.norm(self.words(words) + self.place[:, : words.shape[1]])
        for layer in self.layers:
            x = layer(x)
        return self.choose(torch.cat([mark @ x[0], word @ x[0]])[None])[0, 0]


class BertLayer(nn.Module):
    def __init__(self, w, at):
        super().__init__()
        self.q, self.k, self.v, self.out = (nn.Linear(312, 312) for _ in range(4))
        self.up, self.down, self.norm1, self.norm2 = nn.Linear(312, 600), nn.Linear(600, 312), nn.LayerNorm(312, eps=1e-12), nn.LayerNorm(312, eps=1e-12)
        a = f"{at}.attention"
        fill(self, w, {"q": f"{a}.self.query", "k": f"{a}.self.key", "v": f"{a}.self.value", "out": f"{a}.output.dense", "norm1": f"{a}.output.LayerNorm",
                       "up": f"{at}.intermediate.dense", "down": f"{at}.output.dense", "norm2": f"{at}.output.LayerNorm"})

    def forward(self, x):
        q, k, v = (f(x).reshape(-1, 12, 26).transpose(0, 1) for f in (self.q, self.k, self.v))
        a = torch.softmax(q @ k.transpose(1, 2) / math.sqrt(26), -1) @ v
        x = self.norm1(x + self.out(a.transpose(0, 1).reshape(1, -1, 312)))
        return self.norm2(x + self.down(F.gelu(self.up(x))))


def shrink(source, target):
    from onnxruntime.quantization import QuantType, quantize_dynamic
    with tempfile.TemporaryDirectory() as folder:  # the tool writes next to its source
        copy = Path(folder) / "model.onnx"
        copy.write_bytes(Path(source).read_bytes())
        quantize_dynamic(copy, target, weight_type=QuantType.QInt8, op_types_to_quantize=["MatMul", "Gather"])


def stress(accentor, folder, out):
    n = torch.export.Dim("n", min=2, max=2000)
    simple, solver = accentor.accentor, accentor.homosolver
    net = Accent(simple.model).eval()
    torch.onnx.export(net, (torch.arange(9),), out / "russian-accent.onnx", input_names=["parts"], output_names=["stress", "yo"], dynamic_shapes=({0: n},), opset_version=18, external_data=False)
    yo = Yo(solver.model).eval()
    ids = torch.tensor([solver.tokenizer("Мы знаем, что [HOMO] все [/HOMO] уже пришли домой.")])
    start, end = (int((ids[0] == t).nonzero()[0]) for t in (solver.tokenizer.homo_start_id, solver.tokenizer.homo_end_id))
    mark, word = torch.zeros(ids.shape[1]), torch.zeros(ids.shape[1])
    mark[start], word[start + 1 : end] = 1, 1 / (end - start - 1)
    gap = float(yo(ids, mark, word) - solver.model(ids, torch.tensor([start]), torch.tensor([end]))[0, 0])
    if abs(gap) > 1e-3:
        sys.exit(f"the net for е/ё differs by {gap}")
    with tempfile.TemporaryDirectory() as temp:
        whole = Path(temp) / "yo.onnx"
        torch.onnx.export(yo, (ids, mark, word), whole, input_names=["words", "mark", "word"], output_names=["second"], dynamic_shapes=({1: n}, {0: n}, {0: n}), opset_version=18, external_data=False)
        shrink(whole, out / "russian-yo.onnx")
    shrink(folder / "nn/nn_omograph/turbo3.1/model.onnx", out / "russian-homographs.onnx")

    pairs = json.loads((folder / "nn/nn_omograph/turbo3.1/tokenizer.json").read_text())
    vocabulary, added = pairs["model"]["vocab"], {t["content"]: t["id"] for t in pairs["added_tokens"]}
    parts, words = simple.model.embedding.ngram_dict, solver.tokenizer.vocab
    in_order = lambda table: [k for k, _ in sorted(table.items(), key=lambda t: t[1])]
    for table in (parts, vocabulary, words):
        if sorted(table.values()) != list(range(len(table))):
            sys.exit("a dictionary with gaps")
    tables = {
        "parts": in_order(parts),
        "exceptions": {k: list(v) for k, v in simple.exceptions.items()},
        "yo": {k: sorted(v) for k, v in solver.yohomodict.items()},
        "words": in_order(words),
        "homographs": json.loads(gzip.decompress((folder / "dictionary/omographs.json.gz").read_bytes())),
        "pieces": in_order(vocabulary),
        "merges": pairs["model"]["merges"],
        "added": added,
    }
    if any(len(v) != 2 for v in tables["yo"].values()):
        sys.exit("a word with more than two ways")
    (out / "russian-words.json").write_text(json.dumps(tables, ensure_ascii=False, separators=(",", ":"), sort_keys=True))


def reference(package, folder, out):
    """What the originals make of the phrases, for the tests of fnq-voice."""
    import onnxruntime as ort
    import ruaccent
    from ruaccent.text_preprocessor import TextPreprocessor
    accentor, letters = package.packages[0].accentor, re.compile("[а-яё+]+", re.I)
    solver = accentor.homosolver
    solver.compiled_phrases, solver.homodict = {}, solver.yohomodict
    other = ruaccent.RUAccent()
    other.load(omograph_model_size="turbo3.1", use_dictionary=True, workdir=str(folder))
    other.omograph_model.session = ort.InferenceSession(out / "russian-homographs.onnx", providers=["CPUExecutionProvider"])

    def mark(text):
        first = accentor(text)
        sentence = TextPreprocessor.analyze(first.replace("+", ""))
        words = {i: t.text for i, t in enumerate(sentence.tokens) if t.is_word and t.is_clean}
        other._apply_omographs(sentence, words)
        better = iter([words[i] for i in sorted(words) if letters.fullmatch(words[i])])
        return letters.sub(lambda m: (lambda b: b if "+" in b else m[0])(next(better)), first)

    right = total = 0
    marks = []
    for line in (Path(__file__).parent / "phrases.txt").read_text().splitlines():
        if not line or line[0] == "#":
            continue
        marked = mark(line.replace("+", ""))
        marks.append([line.replace("+", ""), marked])
        for want, got in zip(letters.findall(line), letters.findall(marked)):
            if "+" in want:
                total += 1
                right += want.lower() == got.lower()
    print(f"stress: {right} of {total} right")
    (out / "check").mkdir(exist_ok=True)
    text = "Почему он молчит? Учёные давно заметили, что городские птицы поют громче лесных."
    package.apply_tts(text=mark(text), speaker="eugene", sample_rate=24000).numpy().astype("<f4").tofile(out / "check/sound.f32")
    (out / "check/marks.json").write_text(json.dumps({"marks": marks, "text": text}, ensure_ascii=False, indent=0))


if __name__ == "__main__":
    torch.set_grad_enabled(False)
    package = torch.package.PackageImporter(sys.argv[1]).load_pickle("tts_models", "model")
    package.apply_tts(text="Привет.", speaker="eugene", sample_rate=24000)  # unpacks the weights
    folder, out = Path(sys.argv[2]), Path(sys.argv[3])
    halves = build(package.packages[0].models[0].state_dict())
    export(*halves, out)
    check(package, *halves, out)
    stress(package.packages[0].accentor, folder, out)
    reference(package, folder, out)
