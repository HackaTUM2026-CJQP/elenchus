"""Deterministic lecture scripts for the mock providers (``MOCK_AWS=true``).

A script is an endless sequence of sections, one concept each, with spoken
sentences ("Gradient descent is ...", "A common mistake is that ...") and a
matching slide. Its order, timing and wording follow from a seed derived from
the recording's playlist path, so the mock media source, transcriber and slide
describer agree on what is said and shown at any second, and the same
recording always yields the same mock lecture.
"""

import base64
import hashlib
import json
import random
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from app.models import Language
from app.services.text_analysis import capitalize_first


@dataclass(frozen=True, slots=True)
class Concept:
    term: str
    subject: str
    """The term as a sentence subject, with its article where needed."""
    definition: str
    """Completes "<subject> is ..." / "<subject> ist ..."."""
    detail: str
    extra: str
    example: str
    pitfall: str
    """Completes "A common mistake is that ..." / "..., dass ..."."""


def _concept(term: str, subject: str, *rest: str) -> Concept:
    return Concept(term, subject, *rest)


_CONCEPTS_EN: tuple[Concept, ...] = (
    _concept(
        "gradient descent",
        "gradient descent",
        "an iterative optimization method that moves the parameters a small step "
        "against the gradient of the loss",
        "the learning rate determines how large each update step is",
        "with a learning rate that is too large, the loss can oscillate or even "
        "diverge",
        "fitting a straight line to measurements by repeatedly adjusting slope and "
        "intercept",
        "people forget to normalize the input features, which makes the loss surface "
        "badly conditioned",
    ),
    _concept(
        "backpropagation",
        "backpropagation",
        "the algorithm that computes the gradient of the loss with respect to every "
        "weight by applying the chain rule backwards through the network",
        "the activations of the forward pass are cached and reused in the backward "
        "pass",
        "its cost is roughly the same as one additional forward pass",
        "a two-layer network where the output error is multiplied by the local "
        "derivatives layer by layer",
        "students mix up the order of the matrix products in the backward pass",
    ),
    _concept(
        "overfitting",
        "overfitting",
        "the situation in which a model fits the training data very well but "
        "generalizes poorly to unseen data",
        "a growing gap between training error and validation error is the typical "
        "symptom",
        "more training data or a simpler model usually reduces it",
        "a high-degree polynomial that passes through every training point but "
        "oscillates wildly in between",
        "people judge their model only by the training loss",
    ),
    _concept(
        "regularization",
        "regularization",
        "a family of techniques that constrain a model to reduce overfitting",
        "L2 regularization adds the squared norm of the weights to the loss",
        "the regularization strength is a hyperparameter that is tuned on the "
        "validation set",
        "weight decay in a neural network",
        "the regularization strength is tuned on the test set, which leaks "
        "information about the test data",
    ),
    _concept(
        "activation function",
        "an activation function",
        "a non-linear function that is applied to the weighted input of every neuron",
        "without non-linear activations, a deep network collapses into a single "
        "linear mapping",
        "ReLU is popular because its gradient does not vanish for positive inputs",
        "the ReLU function, which returns the input if it is positive and zero "
        "otherwise",
        "people stack linear layers without any activation and expect more "
        "expressive power",
    ),
    _concept(
        "convolutional layer",
        "a convolutional layer",
        "a layer that slides small learnable filters over the input and shares the "
        "same weights at every position",
        "weight sharing keeps the number of parameters small and makes the layer "
        "translation equivariant",
        "stacking several of these layers increases the receptive field",
        "a three-by-three edge filter that is applied to every patch of an image",
        "students confuse the number of filters with the size of each filter",
    ),
    _concept(
        "batch normalization",
        "batch normalization",
        "a technique that normalizes the activations of a layer with the mean and "
        "variance of the current mini-batch",
        "at test time it uses running averages that were collected during training",
        "it often allows higher learning rates and faster convergence",
        "a normalization layer placed between a convolution and its ReLU",
        "people forget to switch the model to evaluation mode before testing",
    ),
    _concept(
        "cross-entropy loss",
        "the cross-entropy loss",
        "a loss function that measures how far the predicted class probabilities "
        "are from the true labels",
        "it penalizes confident wrong predictions very strongly",
        "together with a softmax output it gives particularly simple gradients",
        "the standard training objective for image classification",
        "a softmax is applied twice, once in the model and once inside the loss",
    ),
    _concept(
        "dropout",
        "dropout",
        "a regularization method that randomly deactivates neurons during training",
        "each neuron is kept with a fixed probability in every training step",
        "at test time all neurons are active and the activations are scaled "
        "accordingly",
        "dropping half of the hidden units of a fully connected layer in every "
        "iteration",
        "dropout is accidentally left active during evaluation",
    ),
    _concept(
        "learning rate schedule",
        "a learning rate schedule",
        "a rule that changes the learning rate over the course of training",
        "large steps early on speed up progress, and small steps later help to "
        "settle into a minimum",
        "warm-up phases slowly increase the learning rate at the very beginning",
        "dividing the learning rate by ten whenever the validation loss stops "
        "improving",
        "the schedule is copied from a paper without adapting it to the batch size",
    ),
    _concept(
        "recursion",
        "recursion",
        "a technique in which a function solves a problem by calling itself on "
        "smaller instances of the same problem",
        "every recursive function needs a base case that stops the recursion",
        "each call gets its own frame on the call stack",
        "computing the factorial of n as n times the factorial of n minus one",
        "the base case is missing, which leads to infinite recursion and a stack "
        "overflow",
    ),
    _concept(
        "breakpoint",
        "a breakpoint",
        "a marker that pauses the program at a specific line so that its state can "
        "be inspected in the debugger",
        "while the program is paused, you can step over, step into or continue the "
        "execution",
        "conditional breakpoints only stop when a given expression is true",
        "a breakpoint inside a loop that shows how a counter variable changes",
        "students scatter print statements everywhere instead of stepping through "
        "the code",
    ),
    _concept(
        "call stack",
        "the call stack",
        "the stack of active function calls, where every frame stores local "
        "variables and the return address",
        "a new frame is pushed on every call and popped when the function returns",
        "the debugger shows the call stack so that you can see how the program got "
        "to the current line",
        "the chain of frames from main down to the function that threw an exception",
        "people assume that local variables survive after their function has returned",
    ),
    _concept(
        "hash table",
        "a hash table",
        "a data structure that maps keys to values by computing an array index from "
        "a hash of the key",
        "with a good hash function, lookups take constant time on average",
        "collisions are resolved with chaining or open addressing",
        "a dictionary that maps student IDs to grades",
        "mutable objects are used as keys and then changed after insertion",
    ),
    _concept(
        "binary search",
        "binary search",
        "an algorithm that finds an element in a sorted array by repeatedly halving "
        "the search interval",
        "it needs only a logarithmic number of comparisons",
        "the array has to be sorted before the search starts",
        "looking up a word in a printed dictionary by opening it in the middle",
        "the interval bounds are updated incorrectly, which causes an off-by-one error",
    ),
    _concept(
        "Big O notation",
        "Big O notation",
        "a notation that describes how the running time or memory of an algorithm "
        "grows with the input size",
        "constant factors and lower-order terms are ignored",
        "it describes an upper bound on the growth rate",
        "two nested loops over n elements, which take quadratic time",
        "people conclude that an algorithm with a better bound is always faster, "
        "even for tiny inputs",
    ),
    _concept(
        "unit test",
        "a unit test",
        "an automated test that checks a small piece of code, such as a single "
        "function, in isolation",
        "good unit tests are fast, deterministic and independent of each other",
        "running them after every change catches regressions early",
        "a test asserting that a sorting function returns an empty list for an "
        "empty input",
        "the tests only cover the happy path and ignore edge cases",
    ),
    _concept(
        "exception",
        "an exception",
        "an object that signals an error and interrupts the normal control flow of "
        "a program",
        "an exception propagates up the call stack until a matching handler catches it",
        "a finally block runs no matter whether an exception occurred",
        "the file-not-found error that is raised when a program opens a missing file",
        "all exceptions are caught and silently ignored, which hides real bugs",
    ),
    _concept(
        "encapsulation",
        "encapsulation",
        "the principle of hiding the internal state of an object behind a "
        "well-defined interface",
        "other code may only change the state through the methods of the object",
        "this makes it possible to change the implementation without breaking callers",
        "a bank account class whose balance can only be changed through deposit and "
        "withdraw",
        "every field is made public, so any code can put the object into an invalid "
        "state",
    ),
    _concept(
        "version control",
        "version control",
        "a system that records changes to files over time so that earlier versions "
        "can be restored",
        "every commit stores a snapshot of the project together with a message",
        "branches allow several lines of development to proceed in parallel",
        "a Git repository in which every bug fix is a separate commit",
        "huge commits mix unrelated changes, which makes them hard to review",
    ),
)

_CONCEPTS_DE: tuple[Concept, ...] = (
    _concept(
        "Gradientenabstieg",
        "der Gradientenabstieg",
        "ein iteratives Optimierungsverfahren, das die Parameter schrittweise "
        "entgegen dem Gradienten der Verlustfunktion verschiebt",
        "die Lernrate bestimmt, wie groß jeder Schritt ist",
        "bei einer zu großen Lernrate kann der Verlust schwingen oder sogar "
        "divergieren",
        "das Anpassen einer Geraden an Messpunkte durch wiederholtes Verändern von "
        "Steigung und Achsenabschnitt",
        "die Eingabemerkmale nicht normiert werden",
    ),
    _concept(
        "Rekursion",
        "die Rekursion",
        "eine Technik, bei der eine Funktion ein Problem löst, indem sie sich selbst "
        "auf kleineren Teilproblemen aufruft",
        "jede rekursive Funktion braucht einen Basisfall, der die Rekursion beendet",
        "jeder Aufruf bekommt einen eigenen Rahmen auf dem Aufrufstapel",
        "die Berechnung der Fakultät von n als n mal die Fakultät von n minus eins",
        "der Basisfall fehlt und dadurch ein Stapelüberlauf entsteht",
    ),
    _concept(
        "Überanpassung",
        "die Überanpassung",
        "die Situation, in der ein Modell die Trainingsdaten sehr gut abbildet, aber "
        "auf neuen Daten schlecht generalisiert",
        "eine wachsende Lücke zwischen Trainingsfehler und Validierungsfehler ist das "
        "typische Symptom",
        "mehr Trainingsdaten oder ein einfacheres Modell helfen meistens dagegen",
        "ein Polynom hohen Grades, das durch jeden Trainingspunkt geht und "
        "dazwischen stark schwankt",
        "man das Modell nur nach dem Trainingsverlust beurteilt",
    ),
    _concept(
        "Hashtabelle",
        "eine Hashtabelle",
        "eine Datenstruktur, die Schlüssel auf Werte abbildet, indem sie aus dem "
        "Hashwert des Schlüssels einen Index berechnet",
        "mit einer guten Hashfunktion dauert ein Zugriff im Mittel konstante Zeit",
        "Kollisionen werden durch Verkettung oder offene Adressierung aufgelöst",
        "ein Wörterbuch, das Matrikelnummern auf Noten abbildet",
        "veränderliche Objekte als Schlüssel verwendet und nach dem Einfügen "
        "geändert werden",
    ),
    _concept(
        "binäre Suche",
        "die binäre Suche",
        "ein Verfahren, das ein Element in einem sortierten Feld findet, indem es "
        "den Suchbereich wiederholt halbiert",
        "sie benötigt nur logarithmisch viele Vergleiche",
        "das Feld muss vor der Suche sortiert sein",
        "das Nachschlagen eines Wortes in einem gedruckten Wörterbuch, das man in "
        "der Mitte aufschlägt",
        "die Intervallgrenzen falsch aktualisiert werden",
    ),
    _concept(
        "Aktivierungsfunktion",
        "eine Aktivierungsfunktion",
        "eine nichtlineare Funktion, die auf die gewichtete Eingabe jedes Neurons "
        "angewendet wird",
        "ohne nichtlineare Aktivierungen fällt ein tiefes Netz zu einer einzigen "
        "linearen Abbildung zusammen",
        "ReLU ist beliebt, weil der Gradient für positive Eingaben nicht verschwindet",
        "die ReLU-Funktion, die positive Eingaben unverändert lässt und negative auf "
        "null setzt",
        "lineare Schichten ohne Aktivierung gestapelt werden",
    ),
    _concept(
        "Haltepunkt",
        "ein Haltepunkt",
        "eine Markierung, an der das Programm im Debugger anhält, damit man seinen "
        "Zustand untersuchen kann",
        "im angehaltenen Zustand kann man Schritt für Schritt weiterlaufen oder die "
        "Ausführung fortsetzen",
        "bedingte Haltepunkte halten nur an, wenn ein Ausdruck wahr ist",
        "ein Haltepunkt in einer Schleife, der zeigt, wie sich ein Zähler verändert",
        "überall Ausgaben eingebaut werden, statt den Code schrittweise zu durchlaufen",
    ),
    _concept(
        "Laufzeitkomplexität",
        "die Laufzeitkomplexität",
        "ein Maß dafür, wie die Rechenzeit eines Algorithmus mit der Eingabegröße "
        "wächst",
        "konstante Faktoren und Terme niedrigerer Ordnung werden dabei ignoriert",
        "die O-Notation beschreibt eine obere Schranke für dieses Wachstum",
        "eine doppelte Schleife über n Elemente, die quadratische Zeit benötigt",
        "man annimmt, ein Algorithmus mit besserer Schranke sei auch bei winzigen "
        "Eingaben schneller",
    ),
    _concept(
        "Kreuzentropie",
        "die Kreuzentropie",
        "eine Verlustfunktion, die misst, wie weit die vorhergesagten "
        "Klassenwahrscheinlichkeiten von den wahren Labels entfernt sind",
        "selbstsichere falsche Vorhersagen werden besonders stark bestraft",
        "zusammen mit einer Softmax-Ausgabe ergeben sich besonders einfache Gradienten",
        "das übliche Trainingsziel bei der Bildklassifikation",
        "die Softmax-Funktion doppelt angewendet wird",
    ),
    _concept(
        "Regularisierung",
        "die Regularisierung",
        "eine Familie von Techniken, die ein Modell einschränken, um Überanpassung "
        "zu verringern",
        "bei der L2-Regularisierung wird die quadrierte Norm der Gewichte zum "
        "Verlust addiert",
        "die Stärke der Regularisierung ist ein Hyperparameter, der auf den "
        "Validierungsdaten gewählt wird",
        "der Gewichtsverfall in einem neuronalen Netz",
        "die Regularisierungsstärke auf den Testdaten eingestellt wird",
    ),
    _concept(
        "Aufrufstapel",
        "der Aufrufstapel",
        "der Stapel der aktiven Funktionsaufrufe, in dem jeder Rahmen lokale "
        "Variablen und die Rücksprungadresse speichert",
        "bei jedem Aufruf wird ein Rahmen abgelegt und beim Rücksprung wieder entfernt",
        "der Debugger zeigt den Aufrufstapel an, damit man sieht, wie das Programm "
        "an die aktuelle Zeile gelangt ist",
        "die Kette von Rahmen von main bis zu der Funktion, die eine Ausnahme "
        "ausgelöst hat",
        "man annimmt, lokale Variablen blieben nach dem Rücksprung erhalten",
    ),
    _concept(
        "Faltungsschicht",
        "eine Faltungsschicht",
        "eine Schicht, die kleine lernbare Filter über die Eingabe schiebt und an "
        "jeder Position dieselben Gewichte verwendet",
        "durch das Teilen der Gewichte bleibt die Zahl der Parameter klein",
        "mehrere solche Schichten hintereinander vergrößern das rezeptive Feld",
        "ein Kantenfilter der Größe drei mal drei, der auf jeden Bildausschnitt "
        "angewendet wird",
        "die Anzahl der Filter mit der Größe eines Filters verwechselt wird",
    ),
)

CONCEPTS: dict[Language, tuple[Concept, ...]] = {"en": _CONCEPTS_EN, "de": _CONCEPTS_DE}

# One section: these sentence kinds in this order, each from one of its templates.
_SECTION_TEMPLATES: dict[Language, tuple[tuple[str, ...], ...]] = {
    "en": (
        (
            "Let us now talk about {term}.",
            "The next topic is {term}.",
            "Now we come to {term}.",
        ),
        (
            "{Subject} is {definition}.",
            "So what exactly is {term}? {Subject} is {definition}.",
        ),
        (
            "You can see the main idea here on the slide.",
            "Have a look at the diagram on the slide.",
            "Let me show you this on the slide.",
        ),
        ("The important point is that {detail}.", "Keep in mind that {detail}."),
        ("In addition, {extra}.", "On top of that, {extra}."),
        ("A typical example is {example}.", "One example of this is {example}."),
        ("Let me write this down for you.", "Take a moment to note this down."),
        (
            "A common mistake is that {pitfall}.",
            "Be careful, because it often happens that {pitfall}.",
        ),
        (
            "So, to summarize: {subject} is {definition}.",
            "Once more: {subject} is {definition}.",
        ),
        ("Are there any questions about {term}?", "Is that clear so far?"),
        ("Good, let us move on.", "Okay, let us go to the next slide."),
    ),
    "de": (
        (
            "Kommen wir nun zum Thema {term}.",
            "Das nächste Thema ist {term}.",
            "Schauen wir uns jetzt das Thema {term} an.",
        ),
        (
            "{Subject} ist {definition}.",
            "Was ist das genau? {Subject} ist {definition}.",
        ),
        (
            "Sie sehen die Grundidee hier auf der Folie.",
            "Schauen Sie sich dazu das Diagramm auf der Folie an.",
            "Ich zeige Ihnen das kurz auf der Folie.",
        ),
        ("Wichtig ist: {detail}.", "Merken Sie sich: {detail}."),
        ("Außerdem gilt: {extra}.", "Dazu kommt: {extra}."),
        ("Ein typisches Beispiel ist {example}.", "Ein Beispiel dafür ist {example}."),
        (
            "Ich schreibe Ihnen das kurz auf.",
            "Nehmen Sie sich kurz Zeit, das mitzuschreiben.",
        ),
        (
            "Ein häufiger Fehler ist, dass {pitfall}.",
            "Passen Sie auf, denn oft passiert es, dass {pitfall}.",
        ),
        (
            "Zusammengefasst: {subject} ist {definition}.",
            "Also noch einmal: {subject} ist {definition}.",
        ),
        ("Gibt es Fragen zum Thema {term}?", "Ist das soweit klar?"),
        ("Gut, dann machen wir weiter.", "Okay, gehen wir zur nächsten Folie."),
    ),
}

_VIEW_MARKER_RE = re.compile(r"STREAM_VERSION_[A-Z]+|(?:COMB|PRES|CAM)(?=\.mp4)")
_JPEG_PAYLOAD_PREFIX = b"tumlive-mock:"

# A 64x36 light-gray baseline JPEG (made with ffmpeg) that mock frames build on.
_BLANK_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjExLjEwMAD/2wBDAAgKCgsKCw0NDQ0NDRAP"
    "EBAQEBAQEBAQEBASEhIVFRUSEhIQEBISFBQVFRcXFxUVFRUXFxkZGR4eHBwjIyQrKzP/xABMAAEB"
    "AAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAAAAAAAAEQAQAAAAAAAAAAAAAAAAAAAAARAQAA"
    "AAAAAAAAAAAAAAAAAAD/wAARCAAkAEADASIAAhEAAxEA/9oADAMBAAIRAxEAPwC6gIgAAAAAAAAA"
    "AAAAAAAAAAAAD//Z"
)


@dataclass(frozen=True, slots=True)
class ScriptSentence:
    start_sec: float
    end_sec: float
    text: str


@dataclass(frozen=True, slots=True)
class ScriptSection:
    start_sec: float
    end_sec: float
    concept: Concept
    sentences: tuple[ScriptSentence, ...]

    def slide_markdown(self, language: Language) -> str:
        concept = self.concept
        example = "Example" if language == "en" else "Beispiel"
        return (
            f"## {capitalize_first(concept.term)}\n"
            f"- {capitalize_first(concept.definition)}\n"
            f"- {capitalize_first(concept.detail)}\n"
            f"- {example}: {concept.example}"
        )


def lecture_seed(playlist_url: str) -> str:
    """A seed that is the same for every view of one recording (the playlist
    path without its view marker; the signed query is never used)."""
    path = urlsplit(playlist_url).path
    return _VIEW_MARKER_RE.sub("", path).strip("/") or "lecture"


def default_language(seed: str) -> Language:
    """The language the mock "detects": German for about a third of lectures."""
    return "de" if seeded_int(seed, "language") % 3 == 0 else "en"


class MockLectureScript:
    """The mock lecture of one recording in one language, built lazily from
    the start of the recording."""

    def __init__(self, seed: str, language: Language) -> None:
        self.seed = seed
        self.language = language
        concepts = CONCEPTS[language]
        order = list(range(len(concepts)))
        random.Random(seeded_int(seed, language, "order")).shuffle(order)
        self._concepts = [concepts[index] for index in order]
        self._sections: list[ScriptSection] = []

    def sections_until(self, end_sec: float) -> list[ScriptSection]:
        while not self._sections or self._sections[-1].end_sec < end_sec:
            start = self._sections[-1].end_sec if self._sections else 0.0
            self._sections.append(self._build_section(len(self._sections), start))
        return self._sections

    def section_at(self, time_sec: float) -> ScriptSection:
        for section in self.sections_until(time_sec):
            if section.start_sec <= time_sec < section.end_sec:
                return section
        return self._sections[-1]

    def sentences_between(
        self, start_sec: float, end_sec: float
    ) -> list[ScriptSentence]:
        return [
            sentence
            for section in self.sections_until(end_sec)
            if section.end_sec > start_sec
            for sentence in section.sentences
            if sentence.start_sec >= start_sec and sentence.end_sec <= end_sec
        ]

    def _build_section(self, index: int, start_sec: float) -> ScriptSection:
        concept = self._concepts[index % len(self._concepts)]
        rng = random.Random(seeded_int(self.seed, self.language, "section", index))
        fields = {
            "term": concept.term,
            "subject": concept.subject,
            "Subject": capitalize_first(concept.subject),
            "definition": concept.definition,
            "detail": concept.detail,
            "extra": concept.extra,
            "example": concept.example,
            "pitfall": concept.pitfall,
        }
        cursor = start_sec + rng.uniform(1.0, 3.0)
        sentences = []
        for templates in _SECTION_TEMPLATES[self.language]:
            text = rng.choice(templates).format(**fields)
            duration = max(2.2, len(text.split()) / rng.uniform(2.0, 2.6))
            sentences.append(
                ScriptSentence(round(cursor, 2), round(cursor + duration, 2), text)
            )
            cursor += duration + rng.uniform(0.6, 2.4)
        end_sec = round(cursor + rng.uniform(2.0, 6.0), 2)
        return ScriptSection(start_sec, end_sec, concept, tuple(sentences))


def mock_frame_jpeg(payload: dict[str, Any]) -> bytes:
    """The blank JPEG with ``payload`` in a comment segment after the JFIF
    header, so a mock frame says which second of which mock lecture it shows."""
    data = _JPEG_PAYLOAD_PREFIX + json.dumps(payload, separators=(",", ":")).encode()
    segment = b"\xff\xfe" + (len(data) + 2).to_bytes(2, "big") + data
    app0_end = 4 + int.from_bytes(_BLANK_JPEG[4:6], "big")
    return _BLANK_JPEG[:app0_end] + segment + _BLANK_JPEG[app0_end:]


def read_mock_frame_payload(jpeg: bytes) -> dict[str, Any] | None:
    """The payload of ``mock_frame_jpeg``, or None for any other image."""
    if jpeg[:2] != b"\xff\xd8":
        return None
    offset = 2
    while offset + 4 <= len(jpeg) and jpeg[offset] == 0xFF:
        marker = jpeg[offset + 1]
        if marker == 0xDA:  # start of scan: no more header segments
            return None
        length = int.from_bytes(jpeg[offset + 2 : offset + 4], "big")
        body = jpeg[offset + 4 : offset + 2 + length]
        if marker == 0xFE and body.startswith(_JPEG_PAYLOAD_PREFIX):
            try:
                payload = json.loads(body[len(_JPEG_PAYLOAD_PREFIX) :])
            except ValueError:
                return None
            return payload if isinstance(payload, dict) else None
        offset += 2 + length
    return None


def seeded_int(*parts: object) -> int:
    digest = hashlib.sha256("\x1f".join(map(str, parts)).encode()).digest()
    return int.from_bytes(digest[:8], "big")
