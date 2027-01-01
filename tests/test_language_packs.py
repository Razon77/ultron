"""Language packs hold the words and voices: moving them out changed no behaviour."""

import re

import pytest

from ultron import languages, ultron_voice
from ultron.server import assistant_tools, ultron_brain


def test_english_loads_first_and_other_packs_follow_alphabetically():
    assert list(languages.packs()) == ["en", "de", "hi"]
    assert all(p["checked_by"] for p in languages.packs().values())


def test_the_confirmation_pattern_is_built_from_every_pack():
    en = languages.get("en")
    de = languages.get("de")
    hi = languages.get("hi")
    expected_yes = (
        rf"^\s*({en['yes']}|{de['yes']}|{hi['yes']})\b[\s.!,]*"
        r"((please|sir|ultron)[\s.!,]*){0,2}$"
    )
    assert ultron_brain._YES.pattern == expected_yes
    assert ultron_brain._NO.pattern == rf"^\s*({en['no']}|{de['no']}|{hi['no']})\b"
    assert (
        ultron_brain._YES_AND.pattern
        == rf"^\s*({en['yes_and']}|{de['yes_and']}|{hi['yes_and']})\b[\s,.!]*(.*)$"
    )


@pytest.mark.parametrize(
    "said",
    [
        "yes",
        "Yes, please, Ultron",
        "haan bhej do",
        "ji",
        "go ahead sir",
        "ja",
        "Ja, Ultron",
        "mach es",
        "schick es ab",
    ],
)
def test_yes_phrases_still_approve(said):
    assert ultron_brain._YES.match(said)


@pytest.mark.parametrize(
    "said", ["ok what will that do", "open notepad", "nahi", "nein", "abbrechen"]
)
def test_other_phrases_do_not_approve(said):
    assert not ultron_brain._YES.match(said)


def test_remember_forget_remind_words_work_across_packs():
    for kind, said in [
        ("remember", "please remember my plate"),
        ("remember", "yaad rakh lo"),
        ("remember", "merk dir meinen Code"),
        ("forget", "forget the code"),
        ("forget", "bhool jao"),
        ("forget", "vergiss den Code"),
        ("remind", "remind me at five"),
        ("remind", "yaad dila dena"),
        ("remind", "erinnere mich um f?nf"),
    ]:
        assert re.search(rf"\b({languages.phrases(kind)})\b", said, re.I), said
    assert not re.search(rf"\b({languages.phrases('forget')})\b", "open my mail")
    assert assistant_tools.languages is languages


def test_the_hindi_and_german_voices_and_detection_come_from_the_packs():
    assert ultron_voice.HINDI_VOICE == "hi-IN-MadhurNeural"
    assert ultron_voice.is_hindi("\u0928\u092e\u0938\u094d\u0924\u0947 \u0938\u0930")
    assert ultron_voice.is_hindi("Haan, sir, Vishal sir ne kiya hai. Koi aur baat?")
    assert not ultron_voice.is_hindi("Open my email and read the latest message.")

    assert ultron_voice.GERMAN_VOICE == "de-DE-KillianNeural"
    assert ultron_voice.is_german("Hallo Ultron, wie ist das Wetter heute?")
    assert ultron_voice.is_german("Erledigt.")
    assert not ultron_voice.is_german("Open my email and read the latest message.")
    assert ultron_voice._pick_voice("Hallo!", lang="de-DE") == "de-DE-KillianNeural"


@pytest.mark.parametrize(
    "tool, args, refusal",
    [
        ("forget", {"fact": "x"}, "Only forget things when the user asks."),
        ("set_reminder", {"text": "x"}, "Only set reminders the user asked for."),
    ],
)
def test_the_tools_check_the_words_from_the_packs(tool, args, refusal):
    assert assistant_tools.run(tool, args, said="open my mail") == refusal
