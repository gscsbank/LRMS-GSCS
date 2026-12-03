// js/pdf-scanner.js v3.0

if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
}

// ── Sinhala FM Font → Unicode → English (Romanized) Name Converter ────────────
const FM_INDICATOR_REGEX = /[\u0080-\u024F\u2013-\u203A;=+%*|<>{}\[\]\\~`]|(?:^|\s)\.[a-zA-Z]|f\.a|,[dsa]\b|l=/;
const SINHALA_UNICODE_REGEX = /[\u0D80-\u0DFF]/;

function isFMSinhala(str) {
    if (!str) return false;
    const s = String(str).trim();
    if (!s || SINHALA_UNICODE_REGEX.test(s)) return false;
    if (FM_INDICATOR_REGEX.test(s)) return true;
    // Also catch short FM-only names/initials with no special chars (e.g. "B tï ohdj;s" or "r;akdhl")
    const fmWords = s.split(/\s+/);
    const fmInitialTokens = new Set(['ta', 'tï', 'tka', 'ms', 'mS', 'B', 'ví', 'vns', 'vs', 'á', 'gS', 'ä', 'fla', 'wd¾', 't,a', 'tia', 'fca', 'whs', 'cs', 'tÉ']);
    return fmWords.some(w => fmInitialTokens.has(w));
}

function fmToSinhalaUnicode(text) {
    if (!text) return '';
    let s = String(text).trim();

    // Remove trailing apostrophe (FM period) and convert mid-name apostrophes (initials separator) to ". "
    s = s.replace(/'+$/g, '');
    s = s.replace(/([a-zA-Z\u0080-\u024F])'+([a-zA-Z\u0080-\u024F])/g, '$1. $2');
    s = s.replace(/'/g, '.');

    // Handle "f¾" mistyped/OCR'd for "රේ"
    s = s.replace(/f¾/g, 'රේ');

    // Handle Sanyaka prefix backtick (`) before consonants or pre-composed glyphs
    s = s.replace(/`o/g, 'ඳ');
    s = s.replace(/`ÿ/g, 'ඳු');
    s = s.replace(/`È/g, 'ඳි');
    s = s.replace(/`\./g, 'ඟ');
    s = s.replace(/`v/g, 'ඬ');
    s = s.replace(/`n/g, 'ඹ');
    s = s.replace(/`c/g, 'ඦ');
    s = s.replace(/\|/g, 'ඳ');

    // Handle "f" (kombuwa ෙ) before a halant pre-composed glyph -> base consonant + ේ
    const fHalantMap = {
        'í': 'බේ',
        'Ê': 'ජේ',
        'É': 'චේ',
        'ï': 'මේ',
        'õ': 'වේ',
        'â': 'ඩේ'
    };
    s = s.replace(/f([íÊÉïõâ])/g, (_, ch) => fHalantMap[ch] || ('f' + ch));

    // Handle "ft" -> ඓ
    s = s.replace(/ft/g, 'ඓ');

    // Handle "f" (kombuwa ෙ) + consonant/cluster + vowel modifier (d/a/!)
    // First, move ispilla (s/S) after rakaransaya (%) when it precedes % (e.g. "ls%" -> "l%s", "YS%" -> "Y%S")
    s = s.replace(/([lL\.>pPcC\[\{gGvVK;:oOkmMnNuhr,jYIsy<\*])([sS])%/g, '$1%$2');

    // Handle "f" before consonant + optional (% or H) + optional (da | d | a | !)
    const fmConsonant = '(?:CI|ඳ|ඟ|ඬ|ඹ|ඦ|[lL\\.>pPcC\\[\\{gGvVK;:oOkmMnNuhr,jYIsy<\\*])(?:%|H)?';
    const kombuRegex = new RegExp(`f(${fmConsonant})(da|d|a|!)`, 'g');
    s = s.replace(kombuRegex, (_, cons, mod) => {
        if (mod === 'da') return cons + 'ෝ';
        if (mod === 'd')  return cons + 'ො';
        if (mod === 'a')  return cons + 'ේ';
        if (mod === '!')  return cons + 'ෞ';
        return cons + 'ෙ';
    });
    const kombuSimpleRegex = new RegExp(`f(${fmConsonant})`, 'g');
    s = s.replace(kombuSimpleRegex, '$1ෙ');

    // Multi-char vowels & special ligatures
    const multiMap = [
        ['wd', 'ආ'], ['wE', 'ඈ'], ['we', 'ඇ'], ['w', 'අ'],
        ['W!', 'ඌ'], ['W', 'උ'],
        ['ta', 'ඒ'], ['t', 'එ'],
        ['Ta', 'ඕ'], ['T!', 'ඖ'], ['T', 'ඔ'],
        ['CI', 'ක්\u200dෂ'],
        ['´', 'ඕ']
    ];
    for (const [k, v] of multiMap) {
        s = s.split(k).join(v);
    }

    // Pre-composed FM glyphs
    const precomposedMap = {
        'á': 'ටි', 'à': 'ටී',
        'ä': 'ඩි', 'ã': 'ඩී',
        'É': 'ච්', 'Ñ': 'චි', 'Ò': 'චී',
        'Ê': 'ජ්', 'ð': 'ජි', 'Ô': 'ජී', 'Ë': 'ජී',
        'È': 'දි', 'Þ': 'දා', 'ÿ': 'දු', '¥': 'දූ', 'ø': 'ද්\u200dර', 'â': 'ඩ්',
        '÷': 'ඳු', 'Õ': 'ඟ',
        'í': 'බ්', 'ì': 'බි', 'î': 'බී',
        'ï': 'ම්', 'ñ': 'මි', 'ò': 'මී', 'ó': 'මී',
        'õ': 'ව්', 'ú': 'වි', 'ù': 'වී', 'ü': 'ව්',
        'Í': 'රී', 'ß': 'රි',
        '‚': 'ණි', 'Œ': 'ණී',
        '¨': 'ලු', '¿': 'ළු', 'Z': 'ළු'
    };

    // Single FM consonants & vowel signs
    const charMap = {
        'l': 'ක', 'L': 'ඛ', '.': 'ග', '>': 'ඝ',
        'p': 'ච', 'P': 'ඡ', 'c': 'ජ', 'C': 'ඣ', '[': 'ඤ', '{': 'ඥ',
        'g': 'ට', 'G': 'ඨ', 'v': 'ඩ', 'V': 'ඪ', 'K': 'ණ',
        ';': 'ත', ':': 'ථ', 'o': 'ද', 'O': 'ධ', 'k': 'න',
        'm': 'ප', 'M': 'ඵ', 'n': 'බ', 'N': 'භ', 'u': 'ම',
        'h': 'ය', 'r': 'ර', ',': 'ල', 'j': 'ව',
        'Y': 'ශ', 'I': 'ෂ', 'i': 'ස', 'y': 'හ', '<': 'ළ', '*': 'ෆ',
        'd': 'ා', 'e': 'ැ', 'E': 'ෑ',
        's': 'ි', 'S': 'ී',
        'q': 'ු', '=': 'ු',
        'Q': 'ූ', '+': 'ූ',
        'D': 'ෘ',
        'a': '්',
        'x': 'ං',
        'H': '්\u200dය',
        '%': '්\u200dර',
        '¾': 'ර්'
    };

    let out = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (precomposedMap[ch]) out += precomposedMap[ch];
        else if (charMap[ch])   out += charMap[ch];
        else                    out += ch;
    }
    return out;
}

function sinhalaUnicodeToEnglish(unicodeStr) {
    if (!unicodeStr) return '';

    const initialWords = {
        'ඒ': 'A.', 'බී': 'B.', 'සී': 'C.', 'ඩී': 'D.', 'ඩි': 'D.',
        'ඊ': 'E.', 'එෆ්': 'F.', 'ජී': 'G.', 'ජි': 'G.', 'එච්': 'H.',
        'අයි': 'I.', 'ජේ': 'J.', 'කේ': 'K.', 'එල්': 'L.', 'එම්': 'M.',
        'එන්': 'N.', 'ඕ': 'O.', 'පී': 'P.', 'පි': 'P.', 'කිව්': 'Q.',
        'ආර්': 'R.', 'එස්': 'S.', 'ටී': 'T.', 'ටි': 'T.', 'යූ': 'U.',
        'වී': 'V.', 'වි': 'V.', 'ඩබ්ලිව්': 'W.', 'ඩබ්': 'W.', 'ඩබ්ලිව්.': 'W.',
        'එක්ස්': 'X.', 'වයි': 'Y.', 'ඉසෙඩ්': 'Z.'
    };

    const indepVowels = {
        'අ': 'a', 'ආ': 'a', 'ඇ': 'a', 'ඈ': 'a',
        'ඉ': 'i', 'ඊ': 'ee', 'උ': 'u', 'ඌ': 'oo',
        'ඍ': 'ru', 'එ': 'e', 'ඒ': 'e', 'ඓ': 'ai',
        'ඔ': 'o', 'ඕ': 'o', 'ඖ': 'au'
    };

    const consonants = {
        'ක': 'k', 'ඛ': 'kh', 'ග': 'g', 'ඝ': 'gh', 'ඞ': 'ng', 'ඟ': 'ng',
        'ච': 'ch', 'ඡ': 'ch', 'ජ': 'j', 'ඣ': 'jh', 'ඤ': 'gn', 'ඥ': 'gn', 'ඦ': 'nj',
        'ට': 't', 'ඨ': 'th', 'ඩ': 'd', 'ඪ': 'dh', 'ණ': 'n', 'ඬ': 'nd',
        'ත': 'th', 'ථ': 'th', 'ද': 'd', 'ධ': 'dh', 'න': 'n', 'ඳ': 'nd',
        'ප': 'p', 'ඵ': 'ph', 'බ': 'b', 'භ': 'bh', 'ම': 'm', 'ඹ': 'mb',
        'ය': 'y', 'ර': 'r', 'ල': 'l', 'ව': 'w',
        'ශ': 'sh', 'ෂ': 'sh', 'ස': 's', 'හ': 'h', 'ළ': 'l', 'ෆ': 'f'
    };

    const vowelSigns = {
        'ා': 'a', 'ැ': 'a', 'ෑ': 'a',
        'ි': 'i', 'ී': 'ee',
        'ු': 'u', 'ූ': 'oo',
        'ෘ': 'ru', 'ෲ': 'ru',
        'ෙ': 'e', 'ේ': 'e', 'ෛ': 'ai',
        'ො': 'o', 'ෝ': 'o', 'ෞ': 'au'
    };

    const convertWord = (word) => {
        if (!word) return '';
        const clean = word.replace(/^\.+|\.+$/g, '');
        if (initialWords[clean]) return initialWords[clean];
        if (!SINHALA_UNICODE_REGEX.test(word)) return word;

        let res = '';
        let i = 0;
        while (i < word.length) {
            const ch = word[i];
            const next = word[i + 1] || '';

            if (indepVowels[ch]) {
                res += indepVowels[ch];
                i++;
                continue;
            }

            if (ch === 'ං') {
                // "n" before velars/glottals (ග, ක, හ) and most consonants, "m" before labials (ප, බ, ම)
                if ('පබම'.includes(next)) res += 'm';
                else res += 'n';
                i++;
                continue;
            }

            if (ch === 'ඃ') {
                res += 'h';
                i++;
                continue;
            }

            if (consonants[ch]) {
                // Check for ක්ෂ / ක්\u200dෂ conjunct
                if (ch === 'ක' && next === '්') {
                    const afterHal = word[i + 2] === '\u200D' ? word[i + 3] : word[i + 2];
                    if (afterHal === 'ෂ') {
                        res += 'ksh';
                        i += (word[i + 2] === '\u200D' ? 4 : 3);
                        // Now check vowel sign after ෂ
                        const vSign = word[i] || '';
                        if (vSign === '්') { i++; }
                        else if (vowelSigns[vSign]) {
                            res += (vSign === 'ී' && i === word.length - 1) ? 'i' : vowelSigns[vSign];
                            i++;
                        } else {
                            res += 'a';
                        }
                        continue;
                    }
                }

                res += consonants[ch];
                i++;

                // Check for al-lakuna (්)
                if (word[i] === '්') {
                    i++;
                    // Skip ZWJ (\u200D) if present
                    if (word[i] === '\u200D') i++;
                    // If followed by ර or ය as a conjunct (rakaransaya / yansaya), let the loop handle it
                    continue;
                }

                // Check for vowel sign
                const vSign = word[i] || '';
                if (vowelSigns[vSign]) {
                    if (vSign === 'ී' && i === word.length - 1) {
                        res += 'i';
                    } else {
                        res += vowelSigns[vSign];
                    }
                    i++;
                } else {
                    // Inherent 'a'
                    res += 'a';
                }
                continue;
            }

            if (ch !== '\u200D') {
                res += ch;
            }
            i++;
        }

        if (!res) return '';
        return res.charAt(0).toUpperCase() + res.slice(1);
    };

    // Split by spaces, keeping dot-separated initials clean
    const tokens = unicodeStr.split(/\s+/).filter(Boolean);
    const converted = tokens.map(tok => {
        if (tok.includes('.') && SINHALA_UNICODE_REGEX.test(tok)) {
            return tok.split('.').filter(Boolean).map(part => convertWord(part)).join(' ');
        }
        return convertWord(tok);
    });

    // Merge consecutive single-letter initials like "W. M." -> "W.M."
    let joined = converted.join(' ').replace(/\s+/g, ' ').trim();
    joined = joined.replace(/\b([A-Z]\.)\s+(?=[A-Z]\.)/g, '$1');
    return joined;
}

function convertCustomerNameToEnglish(rawName) {
    if (!rawName) return '';
    const trimmed = String(rawName).trim();
    if (!trimmed) return '';
    if (SINHALA_UNICODE_REGEX.test(trimmed)) {
        return sinhalaUnicodeToEnglish(trimmed);
    }
    if (isFMSinhala(trimmed)) {
        const uni = fmToSinhalaUnicode(trimmed);
        return sinhalaUnicodeToEnglish(uni);
    }
    return trimmed;
}

// ── Utility: extract only digits ─────────────────────────────────────────────
function digitsOnly(str) {
    return String(str || '').replace(/[^0-9]/g, '');
}

// ── Utility: find DB customer matching a PDF row ──────────────────────────────
// Checks:
// 1. Ignores "Loan Closed" and Deleted profiles
// 2. Pass 1: Strict Match on Loan Account No (e.g. "01-3030102-00905")
// 3. Pass 2: Member Account No + Category (for legacy records without loanAccountNo)
function findDBMatch(existingCustomers, pdfRow) {
    const pdfLoanAcc   = String(pdfRow.loanAccountNo || '').trim();
    const pdfMemberAcc = String(pdfRow.accountNo || '').trim();
    const pdfCategory  = String(pdfRow.category || '').trim();

    const pdflDigits   = digitsOnly(pdfLoanAcc);
    const pdfmDigits   = digitsOnly(pdfMemberAcc);

    // Filter out Loan Closed and Deleted customers — closed loans must NOT be updated!
    const activeCandidates = existingCustomers.filter(ex => 
        !ex.isDeleted && 
        ex.isDeleted !== 'true' && 
        ex.status !== 'Loan Closed'
    );

    // PASS 1: Strict Match by full or digit-matching Loan Account Number
    if (pdfLoanAcc) {
        const match = activeCandidates.find(ex => {
            const exLoanAcc = String(ex.loanAccountNo || '').trim();
            const exlDigits = digitsOnly(exLoanAcc);
            if (!exLoanAcc) return false;
            return exLoanAcc.toLowerCase() === pdfLoanAcc.toLowerCase() || 
                   (pdflDigits.length >= 6 && exlDigits.length >= 6 && exlDigits === pdflDigits);
        });
        if (match) return match;
    }

    // PASS 2: Match by Member Account Number ONLY for legacy records that don't yet have a specific loanAccountNo
    if (pdfMemberAcc) {
        const memberMatches = activeCandidates.filter(ex => {
            const exAccD     = digitsOnly(ex.accountNo);
            const exLoanAccD = digitsOnly(ex.loanAccountNo);
            return (exAccD === pdfmDigits || (exLoanAccD && exLoanAccD === pdfmDigits) || String(ex.accountNo || '').trim() === pdfMemberAcc);
        });

        // If an existing record for this member does NOT have a distinct loanAccountNo yet,
        // and matches the category, we can bind this loan to it.
        const unboundCategoryMatch = memberMatches.find(ex => {
            const exLoan = String(ex.loanAccountNo || '').trim();
            const exCat = String(ex.category || '').trim().toLowerCase();
            const isUnbound = !exLoan || exLoan === String(ex.accountNo || '').trim() || digitsOnly(exLoan) === digitsOnly(ex.accountNo);
            return isUnbound && (exCat === pdfCategory.toLowerCase() || !ex.category);
        });

        if (unboundCategoryMatch) {
            return unboundCategoryMatch;
        }

        // If all existing records for this member already belong to specific other loanAccountNumbers,
        // this is a NEW / SEPARATE loan for this member -> return null so a distinct loan profile is created!
        return null;
    }

    return null;
}

// ── MAIN: Handle PDF Upload ───────────────────────────────────────────────────
async function handlePDFUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    if (typeof pdfjsLib === 'undefined') {
        alert("PDF.js library is not loaded. Please check your internet connection.");
        return;
    }

    const modal       = document.getElementById('pdfLoadingModal');
    const loadingText = document.getElementById('pdfLoadingText');
    if (modal) {
        modal.classList.remove('opacity-0', 'pointer-events-none');
        document.body.classList.add('modal-active');
    }

    try {
        const fileReader = new FileReader();
        fileReader.onload = async function () {
            try {
                const typedarray = new Uint8Array(this.result);
                const pdf = await pdfjsLib.getDocument(typedarray).promise;

                let extractedCustomers = [];
                let currentCategory   = "General Loan";
                let lastCustomer      = null;

                const categoryRules = [
                    // Specific Multi-word / Prefixed rules first
                    { match: /01\s*-\s*(?:w;|ath|අත්|Adv)/i, name: "Advanced Loan" },
                    { match: /අත්තිකාරම්/, name: "Advanced Loan" },
                    { match: /අත්තිකාරම/, name: "Advanced Loan" },
                    { match: /Advance/i, name: "Advanced Loan" },
                    { match: /aththikar/i, name: "Advanced Loan" },
                    { match: /athikar/i, name: "Advanced Loan" },
                    { match: /w;a;sldr/, name: "Advanced Loan" },
                    { match: /w;sldr/, name: "Advanced Loan" },
                    { match: /w;a;s/, name: "Advanced Loan" },

                    // Athwela
                    { match: /අත්වැල/, name: "Athwela Team Loan" },
                    { match: /w;aje,/, name: "Athwela Team Loan" },
                    { match: /Athwela/i, name: "Athwela Team Loan" },

                    // Athamaru
                    { match: /අතමාරු/, name: "Athamaru Loan" },
                    { match: /w;udre/, name: "Athamaru Loan" },
                    { match: /Athamaru/i, name: "Athamaru Loan" },

                    // Other Categories
                    { match: /සාමාන්‍ය/, name: "General Loan" },
                    { match: /idudkH/, name: "General Loan" },
                    { match: /General/i, name: "General Loan" },

                    { match: /ක්ෂණික/, name: "Instant Loan" },
                    { match: /CIKsl/, name: "Instant Loan" },
                    { match: /Instant/i, name: "Instant Loan" },

                    { match: /ස්වශක්ති/, name: "Swashakthi Loan 01" },
                    { match: /iajYla;S/, name: "Swashakthi Loan 01" },
                    { match: /Swashakthi/i, name: "Swashakthi Loan 01" },

                    { match: /ව්‍යාපාරික/, name: "Business Loan" },
                    { match: /jHdmdßl/, name: "Business Loan" },
                    { match: /Business/i, name: "Business Loan" },

                    { match: /දිගු\s*කාලීන/, name: "Long Term Loan" },
                    { match: /දිගුකාලීන/, name: "Long Term Loan" },
                    { match: /os\.=\s*ld,Sk/, name: "Long Term Loan" },
                    { match: /os\.=/, name: "Long Term Loan" },
                    { match: /Long\s*Term/i, name: "Long Term Loan" },

                    { match: /උත්සව/, name: "Festival Loan" },
                    { match: /W;aij/, name: "Festival Loan" },
                    { match: /Festival/i, name: "Festival Loan" }
                ];

                // Regex 1: SmartCoop "All Loans" format (සියලුම ණය ලේඛනය)
                // Col Order: [MemberAcc] [Name] [LoanAcc] [LoanDate] [LoanAmt] [Months] [MonthlyInst] [Balance] [ArrInst] [0] [ArrAmt] [Rate] [Interest] [Penalty] [LastPaidDate]
                const allLoansRegex = /^(\d{5,12})\s+(.+?)(?:\s+|\b)(\d{2}-\d{6,8}-\d{4,6}|\w+-\w+-\w+)\s+(\d{4}-\d{2}-\d{2})\s+([\d,]+(?:\.\d+)?)\s+(\d+)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d.]+)\s*%?\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)(?:\s+(\d{4}-\d{2}-\d{2}|-|N\/A))?/;

                // Regex 2: SmartCoop "Arrears Report" format (කල්පසු ණය ලේඛනය)
                // MUST start with hyphenated loan account number so it never mistakes member numbers for loan numbers
                const arrearsRegex = /^(\d{2}-\d{6,8}-\d{4,6}|[A-Za-z0-9]+-[A-Za-z0-9]+-[A-Za-z0-9]+)\s+(\d+)\s+(.+?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+(\d+)\s+([\d.]+)\s*%\s+([\d,]+(?:\.\d+)?)\s+([\d.]+)\s+(\d{4}-\d{2}-\d{2})(?:\s+(\d{4}-\d{2}-\d{2}))?/;

                // ── Page loop ─────────────────────────────────────────────────
                for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
                    if (loadingText) loadingText.innerText = `Scanning page ${pageNum} of ${pdf.numPages}...`;
                    const page        = await pdf.getPage(pageNum);
                    const textContent = await page.getTextContent();

                    // Group text items by Y coordinate (same line = same Y)
                    const linesMap = new Map();
                    for (const item of textContent.items) {
                        const y = Math.round(item.transform[5]);
                        let key = y;
                        for (const k of linesMap.keys()) {
                            if (Math.abs(k - y) <= 4) { key = k; break; }
                        }
                        if (!linesMap.has(key)) linesMap.set(key, []);
                        linesMap.get(key).push(item);
                    }

                    // Sort Y descending (top → bottom)
                    const sortedY = Array.from(linesMap.keys()).sort((a, b) => b - a);

                    for (const y of sortedY) {
                        const items = linesMap.get(y);
                        items.sort((a, b) => a.transform[4] - b.transform[4]);

                        // Reconstruct line string by joining all items on the line with spaces
                        let lineStr = items.map(i => i.str.trim()).filter(Boolean).join(' ');
                        lineStr = lineStr.replace(/\s+/g, ' ').trim();
                        if (!lineStr) continue;

                        // Category header detection (check non-loan lines against all category rules)
                        const isLoanRow = allLoansRegex.test(lineStr) || arrearsRegex.test(lineStr);
                        if (!isLoanRow) {
                            for (const rule of categoryRules) {
                                if (rule.match.test(lineStr)) {
                                    currentCategory = rule.name;
                                    break;
                                }
                            }
                        }

                        // Try All Loans Format first
                        const matchA = lineStr.match(allLoansRegex);
                        if (matchA) {
                            const arrInst   = parseFloat(matchA[9].replace(/,/g, '')) || 0;
                            const arrAmt    = parseFloat(matchA[11].replace(/,/g, '')) || 0;
                            const balAmt    = parseFloat(matchA[8].replace(/,/g, '')) || 0;
                            const lnAmt     = parseFloat(matchA[5].replace(/,/g, '')) || 0;
                            const monthlyInst = parseFloat(matchA[7].replace(/,/g, '')) || 0;
                            const lnRate    = parseFloat(matchA[12]) || 0;
                            const lnDate    = matchA[4].trim();
                            const lastPaid  = (matchA[15] && matchA[15].match(/^\d{4}-\d{2}-\d{2}$/)) ? matchA[15].trim() : null;
                            const rawName   = matchA[2].replace(/\b\d{7,12}\b/g, '').trim();
                            const cleanName = convertCustomerNameToEnglish(rawName);

                            lastCustomer = {
                                accountNo           : matchA[1].trim(),
                                name                : cleanName,
                                loanAccountNo       : matchA[3].trim(),
                                loanDate            : lnDate,
                                loanAmount          : lnAmt,
                                installmentAmount   : monthlyInst,
                                balanceAmount       : balAmt,
                                interestRate        : lnRate,
                                arrearsAmount       : arrAmt,
                                arrearsInstallments : arrInst,
                                lastPaidDate        : lastPaid,
                                category            : currentCategory,
                                status              : arrInst > 3 ? "High Risk" : "Normal",
                                statusDate          : new Date().toISOString().split('T')[0],
                                addedDate           : new Date().toISOString().split('T')[0],
                                createdDate         : new Date().toISOString().split('T')[0],
                                phone               : '',
                                address             : '',
                                guarantor1          : '',
                                guarantor1Address   : '',
                                guarantor2          : '',
                                guarantor2Address   : ''
                            };
                            extractedCustomers.push(lastCustomer);
                            continue;
                        }

                        // Fallback: Try Arrears Format (Old)
                        const matchB = lineStr.match(arrearsRegex);
                        if (matchB) {
                            const lnAmt   = parseFloat(matchB[4].replace(/,/g, '')) || 0;
                            const balAmt  = parseFloat(matchB[5].replace(/,/g, '')) || 0;
                            const lnRate  = parseFloat(matchB[7]) || 0;
                            const arrAmt  = parseFloat(matchB[8].replace(/,/g, '')) || 0;
                            const arrInst = parseFloat(matchB[9]) || 0;
                            const lnDate  = matchB[10].trim();
                            const lastPaid = matchB[11] || null;
                            const rawNameB = matchB[3].replace(/\b\d{7,12}\b/g, '').trim();
                            const cleanNameB = convertCustomerNameToEnglish(rawNameB);

                            lastCustomer = {
                                loanAccountNo       : matchB[1].trim(),
                                accountNo           : matchB[2].trim(),
                                name                : cleanNameB,
                                loanAmount          : lnAmt,
                                balanceAmount       : balAmt,
                                interestRate        : lnRate,
                                arrearsAmount       : arrAmt,
                                arrearsInstallments : arrInst,
                                loanDate            : lnDate,
                                lastPaidDate        : lastPaid,
                                category            : currentCategory,
                                status              : arrInst > 3 ? "High Risk" : "Normal",
                                statusDate          : new Date().toISOString().split('T')[0],
                                addedDate           : new Date().toISOString().split('T')[0],
                                createdDate         : new Date().toISOString().split('T')[0],
                                phone               : '',
                                address             : '',
                                guarantor1          : '',
                                guarantor1Address   : '',
                                guarantor2          : '',
                                guarantor2Address   : ''
                            };
                            extractedCustomers.push(lastCustomer);
                        }
                    }
                }

                if (loadingText) loadingText.innerText = `Matching ${extractedCustomers.length} records...`;

                // ── Match & Save ──────────────────────────────────────────────
                const allExisting = await window.db.getAll('customers');

                // Build a Member Profile lookup map (by accountNo & digits) so new/sibling loans
                // automatically inherit existing Address, Phone, and Map Location from the member's profile.
                const memberProfileMap = new Map();
                const registerProfile = (rec) => {
                    if (!rec || rec.isDeleted === true || rec.isDeleted === 'true') return;
                    const acc = String(rec.accountNo || '').trim().toLowerCase();
                    const accD = digitsOnly(acc);
                    const keys = [acc, accD && accD.length >= 4 ? accD : ''].filter(Boolean);
                    if (keys.length === 0) return;

                    let prof = keys.map(k => memberProfileMap.get(k)).find(Boolean);
                    if (!prof) prof = { name: '', address: '', phone: '', mapLink: '' };
                    if (!prof.name && rec.name) prof.name = rec.name;
                    if (!prof.address && rec.address) prof.address = rec.address;
                    if (!prof.phone && rec.phone) prof.phone = rec.phone;
                    if (!prof.mapLink && rec.mapLink) prof.mapLink = rec.mapLink;
                    keys.forEach(k => memberProfileMap.set(k, prof));
                };
                (allExisting || []).forEach(registerProfile);

                const getMemberProfile = (accountNo) => {
                    const acc = String(accountNo || '').trim().toLowerCase();
                    const accD = digitsOnly(acc);
                    return memberProfileMap.get(acc) || (accD && accD.length >= 4 ? memberProfileMap.get(accD) : null);
                };

                let updatedCount = 0;
                let newCount     = 0;

                for (const c of extractedCustomers) {
                    try {
                        const match = findDBMatch(allExisting, c);
                        const memberProf = getMemberProfile(c.accountNo);

                        if (match) {
                            updatedCount++;
                            // Persist full loanAccountNo into DB record
                            if (c.loanAccountNo && (!match.loanAccountNo || match.loanAccountNo === match.accountNo)) {
                                match.loanAccountNo = c.loanAccountNo;
                            }
                            // Clean up name if match had embedded digits or garbled FM-font / Sinhala text
                            if (c.name && (!match.name || match.name.match(/\b\d{7,12}\b/) || isFMSinhala(match.name) || SINHALA_UNICODE_REGEX.test(match.name))) {
                                match.name = c.name;
                            }
                            // Backfill shared profile info from sibling loans if missing on this loan
                            if (memberProf) {
                                if (!match.address && memberProf.address) match.address = memberProf.address;
                                if (!match.phone && memberProf.phone) match.phone = memberProf.phone;
                                if (!match.mapLink && memberProf.mapLink) match.mapLink = memberProf.mapLink;
                            }
                            match.loanAmount         = c.loanAmount;
                            match.balanceAmount       = c.balanceAmount;
                            match.arrearsAmount       = c.arrearsAmount;
                            match.arrearsInstallments = c.arrearsInstallments;
                            if (c.category) match.category = c.category;
                            if (c.installmentAmount) match.installmentAmount = c.installmentAmount;
                            if (c.loanDate && !match.loanDate) match.loanDate = c.loanDate;
                            if (c.interestRate) match.interestRate = c.interestRate;
                            if (c.lastPaidDate)  match.lastPaidDate = c.lastPaidDate;

                            // Automatic Bidirectional Status Management:
                            // Protect manual terminal statuses ('Loan Closed' and any 'Legal Action' variants)
                            const currentStatus = String(match.status || 'Normal');
                            const isProtected = currentStatus === 'Loan Closed' || currentStatus.toLowerCase().includes('legal');

                            if (!isProtected) {
                                if (c.arrearsInstallments > 3) {
                                    // Arrears > 3 -> Automatically mark as High Risk
                                    if (match.status !== 'High Risk') {
                                        match.status = 'High Risk';
                                        match.statusDate = new Date().toISOString().split('T')[0];
                                    }
                                } else {
                                    // Arrears <= 3 (Loan paid / recovered) -> Automatically return to Normal
                                    if (match.status !== 'Normal') {
                                        match.status = 'Normal';
                                        match.statusDate = new Date().toISOString().split('T')[0];
                                    }
                                }
                            }

                            // Guarantor 1 & 2 details are kept as manually entered (never overwritten from PDF)
                            await window.db.update('customers', match.id, match);
                        } else {
                            newCount++;
                            c.status = (c.arrearsInstallments > 3) ? 'High Risk' : 'Normal';
                            c.addedDate = c.addedDate || new Date().toISOString().split('T')[0];
                            c.createdDate = c.createdDate || new Date().toISOString().split('T')[0];
                            // Inherit shared Customer Profile (Address, Phone, Map Link) if member already exists
                            if (memberProf) {
                                if (!c.name && memberProf.name) c.name = memberProf.name;
                                if (!c.address && memberProf.address) c.address = memberProf.address;
                                if (!c.phone && memberProf.phone) c.phone = memberProf.phone;
                                if (!c.mapLink && memberProf.mapLink) c.mapLink = memberProf.mapLink;
                            }
                            // Guarantors remain blank for manual entry
                            c.guarantor1 = '';
                            c.guarantor1Address = '';
                            c.guarantor2 = '';
                            c.guarantor2Address = '';
                            await window.db.add('customers', c);
                            registerProfile(c);
                        }
                    } catch (rowErr) {
                        console.error(`Error saving ${c.name}:`, rowErr);
                    }
                }

                if (window.lrmsCache && typeof invalidateCache === 'function') invalidateCache('customers');
                if (modal) { modal.classList.add('opacity-0', 'pointer-events-none'); document.body.classList.remove('modal-active'); }
                event.target.value = '';
                if (typeof loadTableData === 'function') loadTableData();
                if (typeof initDashboardCharts === 'function') initDashboardCharts();

                let msg = `Scan Complete!<br><br>Found in PDF: <b>${extractedCustomers.length}</b> records<br>Updated Existing: <b>${updatedCount}</b> profiles<br>Created New: <b>${newCount}</b> profiles`;
                if (typeof lrmsAlert === 'function') await lrmsAlert(msg);
                else alert(`Scan Complete!\nUpdated: ${updatedCount}\nCreated: ${newCount}`);
                window.location.reload();

            } catch (err) {
                console.error('PDF parse error:', err);
                if (modal) { modal.classList.add('opacity-0', 'pointer-events-none'); document.body.classList.remove('modal-active'); }
                event.target.value = '';
                if (typeof lrmsAlert === 'function') await lrmsAlert('Failed to parse PDF: ' + err.message);
                else alert('Failed to parse PDF: ' + err.message);
            }
        };
        fileReader.readAsArrayBuffer(file);
    } catch (error) {
        if (modal) { modal.classList.add('opacity-0', 'pointer-events-none'); document.body.classList.remove('modal-active'); }
        console.error(error);
        event.target.value = '';
    }
}

// ── Fix Duplicates: merge true duplicate (same accountNo + same category) entries
async function fixDuplicateCustomers() {
    const allDocs = await window.db.getAll('customers');
    const active  = allDocs.filter(c => !c.isDeleted && c.isDeleted !== 'true');

    // Group by unique loanAccountNo when available, or digitsOnly(accountNo) + category for legacy records
    const groups = {};
    for (const c of active) {
        const cleanLoanDigits = digitsOnly(c.loanAccountNo);
        const cleanAccDigits  = digitsOnly(c.accountNo);
        const hasDistinctLoanNo = cleanLoanDigits && cleanLoanDigits.length >= 6 && cleanLoanDigits !== cleanAccDigits;
        
        const key = hasDistinctLoanNo 
            ? ('loan_' + cleanLoanDigits) 
            : ('acc_' + cleanAccDigits + '_' + String(c.category || '').trim().toLowerCase());

        if (!key) continue;
        if (!groups[key]) groups[key] = [];
        groups[key].push(c);
    }

    let merged = 0;
    for (const key in groups) {
        const group = groups[key];
        if (group.length <= 1) continue;

        // Sort: prefer entry WITH arrearsInstallments set
        group.sort((a, b) => {
            const aHas = a.arrearsInstallments !== undefined && a.arrearsInstallments !== null;
            const bHas = b.arrearsInstallments !== undefined && b.arrearsInstallments !== null;
            if (aHas && !bHas) return -1;
            if (!aHas && bHas) return 1;
            return (a.id || 0) - (b.id || 0);
        });

        const keeper = group[0];
        for (let i = 1; i < group.length; i++) {
            const dup = group[i];
            if (dup.arrearsInstallments !== undefined) keeper.arrearsInstallments = dup.arrearsInstallments;
            if (dup.lastPaidDate)     keeper.lastPaidDate  = dup.lastPaidDate;
            if (dup.loanAccountNo && dup.loanAccountNo !== dup.accountNo) keeper.loanAccountNo = dup.loanAccountNo;
            if (dup.balanceAmount)    keeper.balanceAmount  = dup.balanceAmount;
            if (dup.arrearsAmount)    keeper.arrearsAmount  = dup.arrearsAmount;
            if (dup.guarantor1 && !keeper.guarantor1) keeper.guarantor1 = dup.guarantor1;
            if (dup.guarantor2 && !keeper.guarantor2) keeper.guarantor2 = dup.guarantor2;
            await window.db.update('customers', dup.id, { ...dup, isDeleted: true });
            merged++;
        }
        await window.db.update('customers', keeper.id, keeper);
    }

    if (window.lrmsCache && typeof invalidateCache === 'function') invalidateCache('customers');
    if (typeof loadTableData === 'function') loadTableData();
    return merged;
}
