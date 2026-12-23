"""Server-side health literacy Q&A engine and transparent risk awareness scoring."""

from __future__ import annotations

from typing import Any

STANDARD_DISCLAIMER = (
    "Educational health information only. CareBridge does not provide medical diagnoses, "
    "prescribe treatments, or replace licensed healthcare professionals."
)

RED_FLAG_PATTERNS = (
    "chest pain",
    "chest pressure",
    "chest tightness",
    "crushing chest",
    "shortness of breath",
    "can't breathe",
    "cannot breathe",
    "trouble breathing",
    "hard to breathe",
    "gasping",
    "face droop",
    "slurred speech",
    "sudden numbness",
    "sudden weakness",
    "stroke",
    "uncontrolled bleeding",
    "coughing up blood",
    "vomiting blood",
    "severe bleeding",
    "fainting",
    "passed out",
    "loss of consciousness",
    "seizure",
    "throat swelling",
    "anaphylaxis",
    "worst headache",
    "sudden severe headache",
    "suicidal",
    "suicide",
    "kill myself",
    "harm myself",
    "self-harm",
    "end my life",
    "heart attack",
    "overdose",
)

DIAGNOSIS_PATTERNS = (
    "do i have",
    "could i have",
    "is this cancer",
    "is this diabetes",
    "diagnose",
    "diagnosis",
    "what disease",
    "what condition do i have",
    "tell me what is wrong",
    "should i take",
    "what pill",
    "what medication",
    "what dose",
    "dosage",
    "stop taking my",
    "replace my medication",
    "prescribe",
    "antibiotic",
    "am i having a",
    "interpret my xray",
    "read my mri",
    "read my ct",
)

ASSISTANT_TOPICS: list[dict[str, Any]] = [
    {
        "id": "a1c",
        "keywords": ("a1c", "hba1c", "hemoglobin a1c", "blood sugar", "glucose"),
        "title": "Understanding the Hemoglobin A1C Test",
        "paragraphs": [
            "A1C is a routine blood test that estimates your average blood sugar level over the past 2 to 3 months. Because it reflects a rolling average rather than a single moment, it usually does not require fasting.",
            "Clinicians interpret A1C alongside your full medical history, age, anemia status, and sometimes a fasting glucose test — a single number alone is never the whole story.",
        ],
        "bullets_heading": "General educational reference ranges",
        "bullets": [
            "Below 5.7% is commonly described as within the typical range for non-pregnant adults.",
            "5.7% to 6.4% is often discussed as a monitoring range where lifestyle and follow-up timing matter.",
            "6.5% or higher is typically repeated and confirmed by a clinician before any diagnosis is made.",
        ],
        "suggested_doctor_question": "Could you explain my A1C result alongside my age and health history, and let me know when we should recheck it?",
    },
    {
        "id": "bp",
        "keywords": ("blood pressure", "bp", "hypertension", "systolic", "diastolic", "120/80", "130/80"),
        "title": "Preparing to Discuss Blood Pressure Readings",
        "paragraphs": [
            "Blood pressure fluctuates naturally throughout the day with stress, sleep, caffeine, pain, and clinic visits. Clinicians look at patterns across multiple calm readings rather than a single measurement.",
            "Bringing a 1-to-2-week log of seated home cuff readings (taken after resting quietly for 5 minutes) often gives your clinician clearer context.",
        ],
        "bullets_heading": "Helpful questions for your appointment",
        "bullets": [
            "Are my clinic readings consistent with a pattern, or should I log home readings for two weeks?",
            "Which cuff size and resting technique gives the most accurate home reading for me?",
            "What lifestyle steps make the biggest practical difference first?",
        ],
        "suggested_doctor_question": "Should I keep a short home blood pressure log before our next follow-up, and what range would prompt an earlier call?",
    },
    {
        "id": "cholesterol",
        "keywords": ("cholesterol", "lipid", "ldl", "hdl", "triglyceride", "statin"),
        "title": "Plain-Language Guide to a Lipid Panel",
        "paragraphs": [
            "A lipid panel measures fats circulating in your blood. Rather than viewing one number in isolation, licensed clinicians review the full pattern together with blood pressure, family history, and age.",
        ],
        "bullets_heading": "Key components",
        "bullets": [
            "LDL: often watched when clinicians evaluate long-term plaque buildup.",
            "HDL: helps carry excess cholesterol back toward the liver.",
            "Triglycerides: circulating fats influenced by recent meals, added sugars, alcohol, movement, and metabolic health.",
        ],
        "suggested_doctor_question": "Looking at my full lipid panel together with my family history, what target approach makes the most sense for me?",
    },
    {
        "id": "checkup",
        "keywords": ("annual", "checkup", "physical", "prepare", "appointment", "visit", "doctor"),
        "title": "How to Prepare for an Annual Checkup",
        "paragraphs": [
            "Routine appointments move quickly. Writing down your top 2–3 priorities beforehand helps you and your clinician focus on what matters most first.",
        ],
        "bullets_heading": "4-step preparation checklist",
        "bullets": [
            "List your top 3 questions in priority order.",
            "Summarize any new symptoms with onset date, frequency, and triggers.",
            "Bring an updated list of medications, supplements, and allergies.",
            "Ask how lab results will be shared and when to follow up.",
        ],
        "suggested_doctor_question": "Which age-appropriate preventive screenings and vaccines should we consider scheduling this year?",
    },
    {
        "id": "headache",
        "keywords": ("headache", "migraine", "head pain", "dizzy", "dizziness"),
        "title": "Understanding When to Seek Care for Headaches",
        "paragraphs": [
            "Many everyday headaches relate to sleep, dehydration, tension, eye strain, or migraines. However, certain warning signs require immediate emergency evaluation rather than waiting.",
        ],
        "bullets_heading": "Seek immediate emergency evaluation for:",
        "bullets": [
            "A sudden, explosive 'worst headache of your life' peaking within seconds to minutes.",
            "Headache with fever, stiff neck, confusion, vision loss, weakness, numbness, or trouble speaking.",
            "Headache starting after a head injury.",
        ],
        "suggested_doctor_question": "Given how often my headaches occur and their pattern, should I track triggers or consider any evaluation?",
    },
    {
        "id": "tsh",
        "keywords": ("tsh", "thyroid", "vitamin d", "iron", "ferritin", "crp", "lab"),
        "title": "Common Wellness Labs: TSH, Vitamin D & Ferritin",
        "paragraphs": [
            "Clinicians sometimes order these blood tests when exploring persistent fatigue, mood shifts, or routine preventive baselines. Reference ranges vary slightly between laboratories.",
        ],
        "bullets_heading": "Quick overview",
        "bullets": [
            "TSH: shows how actively the brain is signaling the thyroid gland.",
            "Vitamin D (25-OH): reflects stored vitamin D supporting bone and immune health.",
            "Ferritin / Iron studies: check stored iron levels affecting energy.",
        ],
        "suggested_doctor_question": "Would checking baseline labs like TSH, Vitamin D, or iron/ferritin be relevant given my symptoms and history?",
    },
]


def answer_health_question(question: str) -> dict[str, Any]:
    cleaned = question.strip() if isinstance(question, str) else ""
    lower = cleaned.lower()

    if any(p in lower for p in RED_FLAG_PATTERNS):
        return {
            "safety_level": "urgent",
            "title": "Please Seek Immediate Professional or Emergency Care",
            "paragraphs": [
                "Your question mentions symptoms or phrases that can indicate an urgent or life-threatening situation. CareBridge cannot evaluate emergencies or provide reassurance about potentially serious symptoms.",
                "If this is happening right now, please call emergency services or have someone take you to the nearest emergency department immediately.",
            ],
            "bullets_heading": "Immediate support contacts",
            "bullets": [
                "US / Canada emergency: 911",
                "International / EU / India emergency: 112 (UK: 999, urgent advice: 111)",
                "Mental health crisis (US / Canada): Call or text 988 (24/7)",
            ],
            "suggested_doctor_question": None,
            "disclaimer": STANDARD_DISCLAIMER,
        }

    if any(p in lower for p in DIAGNOSIS_PATTERNS):
        related = next(
            (t for t in ASSISTANT_TOPICS if any(kw in lower for kw in t["keywords"])),
            None,
        )
        return {
            "safety_level": "boundary",
            "title": "I Cannot Diagnose or Recommend Treatments",
            "paragraphs": [
                "Only a licensed healthcare professional who can examine you and review your full medical history, medications, and test results can diagnose a condition, interpret imaging, or adjust treatments.",
                f"General background only: {related['paragraphs'][0]}"
                if related
                else "I can help you organize your observations and draft clear questions to bring to your clinician.",
            ],
            "bullets_heading": "Helpful next steps with a professional",
            "bullets": [
                "Note when the concern started, how often it happens, and what improves or worsens it.",
                "List all current prescriptions, over-the-counter products, and supplements before asking about changes.",
                "If symptoms feel severe, sudden, or rapidly worsening, contact urgent care or emergency services.",
            ],
            "suggested_doctor_question": f"I would like your clinical evaluation regarding: \"{cleaned[:120]}\" — what factors should we review or rule out?",
            "disclaimer": STANDARD_DISCLAIMER,
        }

    matched = next(
        (t for t in ASSISTANT_TOPICS if any(kw in lower for kw in t["keywords"])),
        None,
    )
    if matched:
        return {
            "safety_level": "educational",
            "title": matched["title"],
            "paragraphs": matched["paragraphs"],
            "bullets_heading": matched["bullets_heading"],
            "bullets": matched["bullets"],
            "suggested_doctor_question": matched["suggested_doctor_question"],
            "disclaimer": STANDARD_DISCLAIMER,
        }

    return {
        "safety_level": "educational",
        "title": "Preparing to Discuss This Topic With Your Clinician",
        "paragraphs": [
            "This educational assistant provides general plain-language context on common preventive topics (such as A1C, blood pressure, cholesterol, TSH/Vitamin D, headaches, and appointment prep).",
            "For individualized medical questions—especially involving new symptoms, lab results, or personal risk—a licensed healthcare professional who knows your history is the safest source of guidance.",
        ],
        "bullets_heading": "Ways to frame your question at a visit",
        "bullets": [
            "Share the specific concern and how long it has been on your mind.",
            "Ask what exams or routine labs could provide clearer answers.",
            "Confirm which warning signs would mean you should follow up sooner.",
        ],
        "suggested_doctor_question": f"Could we discuss \"{cleaned[:120]}\" and how it fits into my overall health plan?",
        "disclaimer": STANDARD_DISCLAIMER,
    }


RISK_DOMAINS: dict[str, dict[str, Any]] = {
    "cardio": {
        "title": "Cardiovascular Wellness Factors",
        "factors": {
            "age": {
                "label": "Age bracket",
                "max_points": 16,
                "options": {"under40": 2, "40_49": 6, "50_59": 11, "60plus": 16},
                "prompt": "Given my age bracket, which preventive heart screenings should I keep on my schedule?",
            },
            "bp": {
                "label": "Usual blood pressure reading",
                "max_points": 22,
                "options": {"optimal": 0, "elevated": 7, "high": 22, "unsure": 10},
                "unknown": {"unsure"},
                "prompt": "My blood pressure has been unclear or elevated — should I track home readings before our next visit?",
            },
            "cholesterol": {
                "label": "Cholesterol check awareness",
                "max_points": 16,
                "options": {"normal": 0, "borderline": 9, "high": 16, "unsure": 8},
                "unknown": {"unsure"},
                "prompt": "Could we review my cholesterol panel (LDL, HDL, triglycerides) and discuss whether it needs repeating?",
            },
            "smoking": {
                "label": "Tobacco or vaping exposure",
                "max_points": 18,
                "options": {"never": 0, "former": 7, "current": 18},
                "prompt": "What evidence-based support options could help me reduce or stay free from tobacco or nicotine?",
            },
            "activity": {
                "label": "Weekly physical movement",
                "max_points": 14,
                "options": {"active": 0, "moderate": 6, "low": 14},
                "prompt": "What kind of gradual weekly movement plan is safest and most realistic for my health profile?",
            },
            "family": {
                "label": "Close family history of early heart issues",
                "max_points": 14,
                "options": {"no": 0, "unsure": 6, "yes": 14},
                "unknown": {"unsure"},
                "prompt": "Since I have a family history (or uncertain history) of heart conditions, does that change my screening plan?",
            },
        },
    },
    "metabolic": {
        "title": "Metabolic & Blood Sugar Factors",
        "factors": {
            "age": {
                "label": "Age bracket",
                "max_points": 16,
                "options": {"under35": 2, "35_44": 6, "45_59": 11, "60plus": 16},
                "prompt": "Based on my age and health history, how often should I ask about an A1C or fasting glucose check?",
            },
            "glucose": {
                "label": "Past A1C or fasting blood sugar result",
                "max_points": 24,
                "options": {"normal": 0, "borderline": 15, "elevated": 24, "unsure": 10},
                "unknown": {"unsure"},
                "prompt": "Could we walk through what my latest A1C or fasting blood sugar result means for me?",
            },
            "waist": {
                "label": "Energy & weight trend over the last year",
                "max_points": 16,
                "options": {"steady": 2, "gradual": 10, "high_fatigue": 16},
                "prompt": "I have noticed changes in my energy or weight trend — what factors or lab checks are worth exploring?",
            },
            "activity": {
                "label": "Daily movement & sitting habits",
                "max_points": 16,
                "options": {"active": 0, "mixed": 8, "low": 16},
                "prompt": "Which small daily movement habits could help support my metabolic health?",
            },
            "nutrition": {
                "label": "Added sugars & fiber balance",
                "max_points": 14,
                "options": {"balanced": 0, "mixed": 7, "frequent_sugar": 14},
                "prompt": "Would meeting with a registered dietitian help me build a practical, sustainable eating routine?",
            },
            "family": {
                "label": "Family history of diabetes",
                "max_points": 14,
                "options": {"no": 0, "unsure": 6, "yes": 14},
                "unknown": {"unsure"},
                "prompt": "How should my family history of diabetes shape how early or often we monitor my blood sugar?",
            },
        },
    },
    "sleepStress": {
        "title": "Sleep & Stress Load Profile",
        "factors": {
            "duration": {
                "label": "Typical weeknight sleep duration",
                "max_points": 20,
                "options": {"7to9": 0, "6to7": 9, "under6": 20, "over9": 13},
                "prompt": "My usual sleep duration is outside 7–9 hours — what underlying causes might be worth ruling out?",
            },
            "quality": {
                "label": "Waking up feeling rested",
                "max_points": 18,
                "options": {"usually": 0, "sometimes": 9, "rarely": 18},
                "prompt": "I rarely wake up feeling refreshed — could sleep quality, iron/vitamin levels, or stress play a role?",
            },
            "breathing": {
                "label": "Loud snoring or pauses in breathing",
                "max_points": 20,
                "options": {"no": 0, "unsure": 6, "yes": 20},
                "unknown": {"unsure"},
                "prompt": "Could you evaluate whether snoring or daytime fatigue warrants a sleep study screening?",
            },
            "stress": {
                "label": "Daily stress load (past 4 weeks)",
                "max_points": 22,
                "options": {"low": 2, "moderate": 11, "high": 22},
                "prompt": "My stress load has felt heavy lately — what supportive care or counseling resources would you recommend?",
            },
            "caffeine": {
                "label": "Late-day caffeine or screen routine",
                "max_points": 20,
                "options": {"gentle": 0, "mixed": 10, "heavy": 20},
                "prompt": "What practical sleep hygiene adjustments should I try first before considering any other options?",
            },
        },
    },
}


def evaluate_risk_assessment(domain_id: str, selections: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    """Validate selections strictly against allowlisted factors and compute educational profile."""
    domain = RISK_DOMAINS.get(domain_id)
    if not domain:
        return None, f"Unsupported risk domain '{domain_id}'. Allowed: {', '.join(RISK_DOMAINS.keys())}."
    if not isinstance(selections, dict) or len(selections) == 0:
        return None, "At least one factor selection is required."

    factors_def = domain["factors"]
    clean_selections: dict[str, str] = {}
    for key, val in selections.items():
        if key not in factors_def:
            return None, f"Unknown factor '{key}' for domain '{domain_id}'."
        if not isinstance(val, str) or val not in factors_def[key]["options"]:
            allowed = ", ".join(factors_def[key]["options"].keys())
            return None, f"Invalid value for '{key}'. Allowed: {allowed}."
        clean_selections[key] = val

    raw_score = 0
    max_answered = 0
    unknown_count = 0
    breakdown: list[dict[str, Any]] = []
    candidate_prompts: list[tuple[float, str]] = []

    for factor_id, fdef in factors_def.items():
        selected_val = clean_selections.get(factor_id)
        if selected_val is None:
            breakdown.append(
                {
                    "factor_id": factor_id,
                    "label": fdef["label"],
                    "selected": None,
                    "level": "unanswered",
                    "ratio": 0.0,
                }
            )
            continue

        pts = fdef["options"][selected_val]
        raw_score += pts
        max_answered += fdef["max_points"]
        is_unknown = selected_val in fdef.get("unknown", set())
        if is_unknown:
            unknown_count += 1
        ratio = pts / fdef["max_points"] if fdef["max_points"] > 0 else 0.0
        level = "unknown" if is_unknown else ("elevated" if ratio >= 0.65 else "moderate" if ratio >= 0.3 else "low")
        breakdown.append(
            {
                "factor_id": factor_id,
                "label": fdef["label"],
                "selected": selected_val,
                "level": level,
                "ratio": round(ratio, 3),
            }
        )
        if level in ("elevated", "moderate", "unknown"):
            candidate_prompts.append((ratio, fdef["prompt"]))

    index_score = round((raw_score / max_answered) * 100) if max_answered > 0 else 0
    missing_count = len(factors_def) - len(clean_selections)
    half_spread = min(24, 6 + missing_count * 5 + unknown_count * 4)
    range_low = max(0, index_score - half_spread)
    range_high = min(100, index_score + half_spread)

    if index_score >= 60:
        tier = "elevated"
        tier_label = "Elevated factor profile — prioritize professional review"
    elif index_score >= 32:
        tier = "moderate"
        tier_label = "Moderate factor profile — worth discussing"
    else:
        tier = "lower"
        tier_label = "Lower factor profile"

    candidate_prompts.sort(key=lambda item: item[0], reverse=True)
    prompts = [p for _, p in candidate_prompts[:3]]

    return {
        "domain": domain_id,
        "domain_title": domain["title"],
        "selections": clean_selections,
        "index_score": index_score,
        "range_low": range_low,
        "range_high": range_high,
        "tier": tier,
        "tier_label": tier_label,
        "breakdown": breakdown,
        "suggested_doctor_questions": prompts,
        "disclaimer": STANDARD_DISCLAIMER,
    }, None
