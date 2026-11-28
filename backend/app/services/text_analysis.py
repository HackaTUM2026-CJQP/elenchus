"""Lightweight text analysis for German and English lecture transcripts.

Language detection (for the language of chat follow-ups), key-term
extraction, definition spotting and keyword overlap. The mock AI provider
builds its questions and summaries from these; nothing here calls a model.
"""

import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from app.models import Language

WORD_RE = re.compile(r"[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß0-9]*(?:[-'’][A-Za-zÄÖÜäöüß0-9]+)*")
_CLAUSE_SPLIT_RE = re.compile(r"[,.;:!?()\[\]{}\"„“”«»…–—]+|\s-\s")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?…])\s+(?=[\"„“'(]?[A-ZÄÖÜ0-9])")


def word_set(text: str) -> frozenset[str]:
    """The casefolded words of a whitespace-separated word list."""
    return frozenset(word.casefold() for word in text.split())


_STOPWORDS_EN = word_set(
    """
a about above after again against all almost also although always am among an
and another any anyone anything are around as at away back be became because
become been before being below between both but by can cannot could did do
does doing done down during each either else enough even ever every few for
from further get gets getting give given go goes going gone got had has have
having he her here hers herself him himself his how however i if in into is it
its itself just least less let lets like likely may me might more most much
must my myself near need needs neither never next no nor not nothing now of
off often on once one only onto or other others our ours ourselves out over own
per perhaps please quite rather really right said same say says see seen
several shall she should show shown since so some something somewhat still such
take takes than that the their theirs them themselves then there therefore
these they thing things this those though through thus to together too toward
two three under until up upon us use used uses using usually very via want
wants was way ways we well were what whatever when where whether which while
who whom whose why will with within without would yes yet you your yours
yourself yourselves okay ok yeah actually basically simply maybe kind sort
"""
)

_STOPWORDS_DE = word_set(
    """
aber alle allem allen aller alles als also am an ander andere anderem anderen
anderer anderes anders auch auf aus bei beim bin bis bist bitte da dabei dadurch
dafür dagegen daher damit dann dar daran darauf darin darum das dass daß davon
dazu dem den denen denn der deren des deshalb dessen die dies diese diesem diesen
dieser dieses doch dort du durch eben ein eine einem einen einer eines einfach
einige einmal er es etwa etwas euch euer eure für gab gar gegen gehen geht genau
gerade gibt gleich gut habe haben hat hatte hätte hatten hier hin hinter ich ihm
ihn ihnen ihr ihre ihrem ihren ihrer im immer in indem ins ist ja je jede jedem
jeden jeder jedes jetzt kann kaum kein keine keinem keinen keiner können könnte
lassen machen macht mal man manche mehr mein meine meist mit muss müssen musste
nach nein nicht nichts noch nun nur ob oder ohne schon sehr sei sein seine seinem
seinen seiner seit selbst sich sie sind so solche soll sollen sollte sondern
sonst sowie über überhaupt um und uns unser unsere unter viel viele vom von vor
während wann war waren warum was weil weiter welche welchem welchen welcher
welches wenn wer werde werden wie wieder will wir wird wirklich wo wohl wollen
würde würden zu zum zur zwar zwischen okay halt sozusagen quasi eigentlich
"""
)

# Words that run through every lecture without carrying its content.
_LECTURE_FILLER = word_set(
    """
lecture lectures slide slides diagram example examples typical common mistake
mistakes careful important point points keep mind remember note notes moment
question questions clear topic topics next exactly addition top main idea
summarize summary once again good move continue happens happen write writing
minute minutes today time look show part course exam students student people
problem problems first second third last new old great sure bit lot things
folie folien diagramm beispiel beispiele typisches typische häufiger häufige
fehler wichtig wichtige merken merken außerdem gilt kommt passen passiert
zusammengefasst thema themen nächste nächsten schauen grundidee zeige zeigen
kurz schreibe mitzuschreiben nehmen zeit fragen frage klar soweit weiter
vorlesung minute minuten heute teil prüfung studierende sehen later early
earlier already instead
"""
)

STOPWORDS = _STOPWORDS_EN | _STOPWORDS_DE | _LECTURE_FILLER

_DE_MARKERS = word_set(
    """der die das und ist nicht ein eine einen wir sie ich es mit auf für dass
    wenn auch noch nur wird werden sind zum zur bei aus oder aber dann kann hier
    jetzt wie ihr uns sich sehr gibt haben hat diese dieser dieses wo"""
)
_EN_MARKERS = word_set(
    """the and is are not a we you it with on for that if only be this there
    here now how what which can of to they have has these those where would
    should"""
)

_ARTICLES = word_set("a an the der die das ein eine einen einem einer des dem den")
_DEFINITION_RE: dict[Language, re.Pattern[str]] = {
    "en": re.compile(
        r"^(?P<subject>(?:(?:a|an|the)\s+)?[^\s,;:]+(?:\s+[^\s,;:]+){0,4}?)"
        r"\s+(?:is|are)\s+(?P<definition>(?:a|an|the|one|any)\s.{12,})$",
        re.IGNORECASE,
    ),
    "de": re.compile(
        r"^(?P<subject>(?:(?:der|die|das|ein|eine)\s+)?[^\s,;:]+(?:\s+[^\s,;:]+){0,4}?)"
        r"\s+(?:ist|sind)\s+(?P<definition>(?:ein|eine|einer|der|die|das)\s.{12,})$",
        re.IGNORECASE,
    ),
}


@dataclass(frozen=True, slots=True)
class Term:
    """A key term of a text: its most frequent spelling and a relevance score."""

    text: str
    key: str
    count: int
    score: float

    @property
    def words(self) -> int:
        return self.text.count(" ") + 1


@dataclass(frozen=True, slots=True)
class Definition:
    """``<subject> is <definition>`` as stated in a sentence."""

    subject: str
    """As spoken, with its article ("a hash table", "der Gradientenabstieg")."""
    term: str
    """The subject without its article."""
    definition: str


def detect_language(text: str, default: Language = "en") -> Language:
    """German or English, by function words and umlauts; ``default`` if unsure."""
    words = [word.casefold() for word in WORD_RE.findall(text)]
    german = sum(word in _DE_MARKERS for word in words)
    german += 2 * sum(text.count(char) for char in "äöüßÄÖÜ")
    english = sum(word in _EN_MARKERS for word in words)
    if german == english:
        return default
    return "de" if german > english else "en"


def is_content_word(token: str, *, min_length: int = 5) -> bool:
    folded = token.casefold()
    if folded in STOPWORDS or token.isdigit():
        return False
    has_signal = any(char.isdigit() for char in token) or any(
        char.isupper() for char in token[1:]
    )
    return len(token) >= min_length or (has_signal and len(token) >= 2)


def split_sentences(text: str) -> list[str]:
    return [part.strip() for part in _SENTENCE_SPLIT_RE.split(text) if part.strip()]


def extract_terms(
    texts: Iterable[str], *, emphasized: Iterable[str] = (), limit: int = 60
) -> list[Term]:
    """Key terms (single words and two-word phrases) by frequency; terms that
    also appear in ``emphasized`` texts (slides) weigh more."""
    counts: Counter[str] = Counter()
    spellings: defaultdict[str, Counter[str]] = defaultdict(Counter)
    _count_terms(texts, counts, spellings)
    emphasized_counts: Counter[str] = Counter()
    _count_terms(emphasized, emphasized_counts, spellings)

    candidates: dict[str, Term] = {}
    for key in counts.keys() | emphasized_counts.keys():
        count = counts[key]
        in_slides = emphasized_counts[key] > 0
        is_phrase = " " in key
        if is_phrase and count < 2 and not in_slides:
            continue
        if not is_phrase and count < 2 and not in_slides and len(key) < 9:
            continue
        score = (count + 2 * emphasized_counts[key]) * (1.8 if is_phrase else 1.0)
        score *= 1.5 if in_slides else 1.0
        score *= min(1.5, 0.6 + len(key) / 12)
        text = spellings[key].most_common(1)[0][0]
        candidates[key] = Term(text=text, key=key, count=count, score=score)

    phrases = [term for term in candidates.values() if " " in term.key]
    selected = []
    for term in candidates.values():
        if " " not in term.key and any(
            term.key in phrase.key.split() and phrase.count >= 0.8 * term.count
            for phrase in phrases
        ):
            continue  # only ever used inside a phrase that is already a term
        selected.append(term)
    selected.sort(key=lambda term: (-term.score, term.key))
    return selected[:limit]


def contains_term(text: str, term: str) -> bool:
    return _term_pattern(term).search(text) is not None


def blank_out(text: str, term: str, blank: str = "_____") -> str | None:
    """``text`` with the first occurrence of ``term`` replaced by ``blank``."""
    pattern = _term_pattern(term)
    if pattern.search(text) is None:
        return None
    return pattern.sub(blank, text, count=1)


def find_definition(sentence: str, language: Language) -> Definition | None:
    """Spot ``X is a/an/the ...`` (``X ist ein/eine/der ...``) sentences."""
    text = sentence.strip().rstrip(".!…").strip()
    for separator in (": ", "? "):
        if separator in text:
            text = text.rsplit(separator, 1)[1].strip()
    match = _DEFINITION_RE[language].match(text)
    if match is None:
        return None
    subject = match["subject"].strip()
    words = subject.split()
    core_words = words[1:] if words and words[0].casefold() in _ARTICLES else words
    if not core_words or not any(
        is_content_word(word, min_length=3) for word in core_words
    ):
        return None
    definition = match["definition"].strip()
    return Definition(subject=subject, term=" ".join(core_words), definition=definition)


def keywords(text: str) -> set[str]:
    """Content words of ``text``, reduced to a crude stem for overlap tests."""
    return {
        _stem(word)
        for word in WORD_RE.findall(text)
        if is_content_word(word, min_length=4)
    }


def overlap(query_keywords: set[str], text: str) -> int:
    return len(query_keywords & keywords(text))


def sentence_score(sentence: str, terms: Sequence[Term], language: Language) -> float:
    """How much substance a sentence carries: the key terms it mentions, a
    bonus for definitions, a penalty for questions and very short sentences."""
    score = sum(term.score for term in terms if contains_term(sentence, term.text))
    if find_definition(sentence, language) is not None:
        score *= 1.5
    word_count = len(WORD_RE.findall(sentence))
    if word_count < 6 or sentence.rstrip().endswith("?"):
        score *= 0.3
    return score


def capitalize_first(text: str) -> str:
    return text[:1].upper() + text[1:] if text else text


def _count_terms(
    texts: Iterable[str],
    counts: Counter[str],
    spellings: defaultdict[str, Counter[str]],
) -> None:
    for text in texts:
        for clause in _CLAUSE_SPLIT_RE.split(text):
            tokens = WORD_RE.findall(clause)
            for index, token in enumerate(tokens):
                if is_content_word(token):
                    _add(token, counts, spellings)
                if (
                    index + 1 < len(tokens)
                    and is_content_word(token, min_length=3)
                    and is_content_word(tokens[index + 1], min_length=3)
                ):
                    _add(f"{token} {tokens[index + 1]}", counts, spellings)


def _add(
    term: str, counts: Counter[str], spellings: defaultdict[str, Counter[str]]
) -> None:
    key = term.casefold()
    counts[key] += 1
    spellings[key][term] += 1


def _term_pattern(term: str) -> re.Pattern[str]:
    return re.compile(
        rf"(?<![\wÄÖÜäöüß]){re.escape(term)}(?![\wÄÖÜäöüß])", re.IGNORECASE
    )


def _stem(word: str) -> str:
    return word.casefold()[:6]
