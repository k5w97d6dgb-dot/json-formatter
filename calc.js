/* JSON 포맷터·검증기 — 순수 JSON 스캐너·포맷터 (DOM 의존 0).
   브라우저에서는 <script src="calc.js"> 로 먼저 불러 `JsonCore` 전역을 만들고,
   Node 에서는 require('./calc.js') 로 그대로 테스트한다(외부 의존성 없음).

   100% 브라우저 로컬 처리. 서버 전송·외부 라이브러리·쿠키·브라우저 저장소 없음.

   단일 패스 자체 스캐너 하나로 세 가지를 함께 계산한다.
     1) 문법 오류의 정확한 줄·열(1부터 시작) — 브라우저 오류 문구를 해석하지 않고
        우리 스캐너가 직접 위치를 계산한다. 줄바꿈 \r\n · \n · \r 모두 처리.
     2) 같은 객체 안의 중복 키 — 객체 스코프마다 키 집합(Set)을 두고 같은 패스에서 기록.
        ("\u0061"과 "a"처럼 이스케이프만 다른 키도 같은 키로 본다.)
     3) 따옴표 없는 정수가 안전한 정수 범위(±9007199254740991)를 넘을 때의
        정밀도 손실 경고. 16자리 이상 큰 정수와 경계값을 BigInt 로 판정한다.
        (유효 숫자가 많은 소수도 왕복 비교로 조용히 경고한다.)

   결과물(정렬·압축)은 스캐너가 만든 구문 트리를 그대로 직렬화하므로
   큰 정수의 원본 숫자 토큰이 반올림되지 않고 그대로 보존된다.
   표준 검증·값 확인에는 내장 JSON.parse 를 교차 확인용으로 함께 쓴다. */
var JsonCore = (function () {
  'use strict';

  var MAX_DEPTH = 512;
  var MAX_SAFE_BIG = typeof BigInt === 'function' ? BigInt('9007199254740991') : null;
  var MAX_SAFE_TEXT = '9007199254740991';

  var ERROR_LABELS = {
    EMPTY_INPUT: '입력 없음',
    UNEXPECTED_EOF: '입력이 중간에 끝남',
    UNEXPECTED_TOKEN: '예상하지 못한 문자',
    TRAILING_COMMA: '마지막 쉼표',
    UNTERMINATED_STRING: '문자열 닫힘 없음',
    CONTROL_CHAR_IN_STRING: '문자열 안 제어 문자',
    SINGLE_QUOTE: '작은따옴표',
    INVALID_ESCAPE: '이스케이프 오류',
    INVALID_UNICODE_ESCAPE: '유니코드 이스케이프 오류',
    LEADING_ZERO: '숫자 앞 불필요한 0',
    INVALID_NUMBER: '숫자 형식 오류',
    UNQUOTED_KEY: '따옴표 없는 키',
    MISSING_COLON: '콜론(:) 누락',
    MISSING_COMMA: '쉼표(,) 누락',
    TRAILING_CHARACTERS: '뒤에 남은 문자',
    COMMENT_NOT_ALLOWED: '주석 사용 불가',
    MAX_DEPTH: '중첩 깊이 초과'
  };

  /* ── 샘플 ─────────────────────────────────────────────────────────── */

  var SAMPLE_CLEAN = [
    '{',
    '  "service": "디지털 꿀팁 연구소",',
    '  "tool": {',
    '    "slug": "json-formatter",',
    '    "name": "JSON 포맷터 · 검증기",',
    '    "version": 2,',
    '    "localOnly": true',
    '  },',
    '  "features": ["정렬", "압축", "검증", "트리 보기"],',
    '  "limits": {',
    '    "maxSafeInteger": 9007199254740991,',
    '    "maxDepth": 512',
    '  },',
    '  "updatedAt": "2026-12-25T09:00:00+09:00",',
    '  "notice": "모든 처리는 브라우저 안에서만 이루어집니다.",',
    '  "deprecated": null',
    '}'
  ].join('\n');

  var SAMPLE_WARNINGS = [
    '{',
    '  "orderId": 9007199254740993,',
    '  "user": {',
    '    "name": "홍길동",',
    '    "name": "김철수"',
    '  },',
    '  "items": [',
    '    { "sku": "A-1", "qty": 2, "price": 9007199254740992 },',
    '    { "sku": "B-2", "qty": 1, "price": 1500 }',
    '  ],',
    '  "ratio": 3.14159265358979323846,',
    '  "memo": "중복 키와 큰 정수, 긴 소수 경고를 확인하세요."',
    '}'
  ].join('\n');

  var SAMPLES = { clean: SAMPLE_CLEAN, warnings: SAMPLE_WARNINGS };

  function getSample(name) {
    if (name === 'clean' || name === 'warnings') return SAMPLES[name];
    return null;
  }

  /* ── 기본 유틸 ────────────────────────────────────────────────────── */

  function isWsCode(c) {
    return c === 32 || c === 9 || c === 10 || c === 13; /* space, tab, LF, CR */
  }

  function codePointLength(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) i++;
      }
      n++;
    }
    return n;
  }

  function utf8ByteLength(s) {
    var b = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) b += 1;
      else if (c < 0x800) b += 2;
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) { b += 4; i++; }
        else b += 3;
      } else b += 3;
    }
    return b;
  }

  /* 줄 시작 오프셋 목록. \r\n 은 한 번의 줄바꿈으로 센다. */
  function computeLineStarts(text) {
    var starts = [0];
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c === 13) {
        if (text.charCodeAt(i + 1) === 10) i++;
        starts.push(i + 1);
      } else if (c === 10) {
        starts.push(i + 1);
      }
    }
    return starts;
  }

  /* 오프셋 → 1부터 시작하는 { line, column }. column 은 유니코드 코드 포인트 기준. */
  function lineColAt(text, starts, offset) {
    if (offset < 0) offset = 0;
    if (offset > text.length) offset = text.length;
    var lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    var lineStart = starts[lo];
    var col = 1;
    for (var i = lineStart; i < offset && i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < offset) {
        var d = text.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) i++;
      }
      col++;
    }
    return { line: lo + 1, column: col };
  }

  function printableChar(ch) {
    if (ch === '\n') return '\\n';
    if (ch === '\r') return '\\r';
    if (ch === '\t') return '\\t';
    if (ch === '') return 'EOF';
    return ch;
  }

  /* 오류 위치 주변 코드 조각. 긴 한 줄(압축된 JSON 등)은 오류 열 주변만 잘라 보여 준다. */
  function makeExcerpt(text, starts, line, offset) {
    var start = starts[line - 1] || 0;
    var end = line < starts.length ? starts[line] : text.length;
    while (end > start && (text.charCodeAt(end - 1) === 10 || text.charCodeAt(end - 1) === 13)) end--;
    var lineStr = text.slice(start, end);
    var colIndex = 0;
    for (var i = start; i < offset && i < end; i++) {
      var c = text.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < offset && i + 1 < end) {
        var d = text.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) i++;
      }
      colIndex++;
    }
    var cps = Array.prototype.slice.call(lineStr);
    var MAX_EXCERPT = 120;
    if (cps.length <= MAX_EXCERPT) {
      return { lineText: lineStr, excerpt: lineStr, caret: colIndex + 1 };
    }
    var winStart = Math.max(0, colIndex - 40);
    var winEnd = Math.min(cps.length, winStart + MAX_EXCERPT);
    winStart = Math.max(0, winEnd - MAX_EXCERPT);
    var prefix = winStart > 0 ? '…' : '';
    var suffix = winEnd < cps.length ? '…' : '';
    var shown = prefix + cps.slice(winStart, winEnd).join('') + suffix;
    return {
      lineText: lineStr,
      excerpt: shown,
      caret: prefix.length + (colIndex - winStart) + 1
    };
  }

  /* ── JSON 경로 표기 ───────────────────────────────────────────────── */

  var IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

  function joinKeyPath(base, key) {
    if (IDENT_RE.test(key)) return base + '.' + key;
    return base + '[' + JSON.stringify(key) + ']';
  }

  function joinIndexPath(base, index) {
    return base + '[' + index + ']';
  }

  /* ── 정수·소수 판정 ───────────────────────────────────────────────── */

  function isUnsafeIntegerToken(raw) {
    if (MAX_SAFE_BIG !== null) {
      try {
        var b = BigInt(raw);
        return b > MAX_SAFE_BIG || b < -MAX_SAFE_BIG;
      } catch (e) { /* 아래 문자열 비교로 폴백 */ }
    }
    var digits = raw.charAt(0) === '-' ? raw.slice(1) : raw;
    digits = digits.replace(/^0+(?=\d)/, '');
    if (digits.length !== MAX_SAFE_TEXT.length) return digits.length > MAX_SAFE_TEXT.length;
    return digits > MAX_SAFE_TEXT;
  }

  /* 10진 표기를 부호·유효숫자·지수 표기로 정규화해 같은 값을 같은 문자열로 만든다.
     예: "1.0" → "1e0", "1e15" → "1e15", "1000000000000000" → "1e15", "0.10" → "1e-1" */
  function canonicalDecimal(input) {
    var s = String(input).trim();
    var sign = '';
    if (s.charAt(0) === '-') { sign = '-'; s = s.slice(1); }
    else if (s.charAt(0) === '+') { s = s.slice(1); }
    var eIdx = s.search(/[eE]/);
    var mant = eIdx >= 0 ? s.slice(0, eIdx) : s;
    var exp = eIdx >= 0 ? parseInt(s.slice(eIdx + 1), 10) : 0;
    if (!isFinite(exp)) exp = 0;
    var dot = mant.indexOf('.');
    var intPart = dot >= 0 ? mant.slice(0, dot) : mant;
    var fracPart = dot >= 0 ? mant.slice(dot + 1) : '';
    var digits = intPart + fracPart;
    if (!/^[0-9]+$/.test(digits)) return s;
    var pointExp = exp - fracPart.length;
    digits = digits.replace(/^0+/, '');
    if (digits === '') return '0';
    var trimmed = digits.replace(/0+$/, '');
    pointExp += digits.length - trimmed.length;
    digits = trimmed;
    return (sign === '-' ? '-' : '') + digits + 'e' + pointExp;
  }

  function significantDigitCount(raw) {
    var c = canonicalDecimal(raw);
    if (c === '0') return 0;
    var body = c.charAt(0) === '-' ? c.slice(1) : c;
    var e = body.indexOf('e');
    return e >= 0 ? body.slice(0, e).length : body.length;
  }

  /* ── 스캐너 ───────────────────────────────────────────────────────── */

  function Parser(src) {
    this.src = src;
    this.len = src.length;
    this.pos = 0;
    this.starts = computeLineStarts(src);
    this.warnings = [];
    this.depth = 0;
    this.stats = { objects: 0, arrays: 0, strings: 0, numbers: 0, booleans: 0, nulls: 0, keys: 0, maxDepth: 0 };
    /* 맨 앞 UTF-8 BOM(U+FEFF)은 무시한다. */
    if (src.charCodeAt(0) === 0xFEFF) this.pos = 1;
  }

  Parser.prototype.positionOf = function (offset) {
    return lineColAt(this.src, this.starts, offset);
  };

  Parser.prototype.fail = function (code, message, offset) {
    throw {
      __jsonScan: true,
      code: code,
      message: message,
      offset: offset == null ? this.pos : offset
    };
  };

  Parser.prototype.skipWs = function () {
    while (this.pos < this.len && isWsCode(this.src.charCodeAt(this.pos))) this.pos++;
  };

  Parser.prototype.parseValue = function (path) {
    this.skipWs();
    if (this.pos >= this.len) {
      this.fail('UNEXPECTED_EOF', '값이 와야 할 자리에 입력이 끝났습니다. JSON 값이 완성되지 않았습니다.', this.pos);
    }
    var ch = this.src.charAt(this.pos);
    if (ch === '{') return this.parseObject(path);
    if (ch === '[') return this.parseArray(path);
    if (ch === '"') return this.parseString(false);
    if (ch === "'") {
      this.fail('SINGLE_QUOTE', "작은따옴표(')는 JSON 문자열로 허용되지 않습니다. 큰따옴표(\")를 사용하세요.", this.pos);
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) return this.parseNumber(path);
    if (ch === 't') return this.parseLiteral('true', true, false, path);
    if (ch === 'f') return this.parseLiteral('false', false, false, path);
    if (ch === 'n') return this.parseLiteral('null', null, true, path);
    if (ch === '/') {
      this.fail('COMMENT_NOT_ALLOWED', 'JSON에는 주석(// 또는 /* */)이 허용되지 않습니다. 주석을 지우고 다시 시도하세요.', this.pos);
    }
    if (ch === 'N' || ch === 'I' || ch === 'u') {
      var word = this.readWord(this.pos);
      if (word === 'NaN' || word === 'Infinity' || word === 'undefined') {
        var particle = word === 'NaN' ? '은' : '는';
        this.fail('UNEXPECTED_TOKEN', "JSON에서 '" + word + "'" + particle + ' 값으로 쓸 수 없습니다. 숫자로 바꾸거나 null, 문자열로 적어 주세요.', this.pos);
      }
    }
    this.fail('UNEXPECTED_TOKEN', "값이 와야 할 자리에 예상하지 못한 문자 '" + printableChar(ch) + "'가 있습니다.", this.pos);
  };

  Parser.prototype.readWord = function (start) {
    var i = start;
    while (i < this.len && /[A-Za-z0-9_$]/.test(this.src.charAt(i))) i++;
    return this.src.slice(start, i);
  };

  Parser.prototype.parseLiteral = function (word, value, isNull, path) {
    var start = this.pos;
    if (this.src.substr(this.pos, word.length) !== word) {
      var bad = this.readWord(start);
      this.fail('UNEXPECTED_TOKEN', "알 수 없는 값입니다: '" + (bad || this.src.charAt(start)) + "' (true·false·null 중 하나를 기대했습니다).", start);
    }
    this.pos += word.length;
    var next = this.src.charAt(this.pos);
    if (next && /[A-Za-z0-9_$]/.test(next)) {
      var token = this.readWord(start);
      this.fail('UNEXPECTED_TOKEN', "알 수 없는 토큰입니다: '" + token + "'", start);
    }
    if (isNull) this.stats.nulls++;
    else this.stats.booleans++;
    return { type: isNull ? 'null' : 'boolean', value: value };
  };

  Parser.prototype.parseString = function (isKey) {
    var start = this.pos;
    if (this.src.charAt(this.pos) !== '"') {
      this.fail('UNEXPECTED_TOKEN', '문자열은 큰따옴표(")로 시작해야 합니다.', this.pos);
    }
    this.pos++;
    var out = '';
    while (true) {
      if (this.pos >= this.len) {
        this.fail('UNTERMINATED_STRING', '문자열이 닫히지 않았습니다. 이 따옴표에서 시작한 문자열에 닫는 큰따옴표(")가 없습니다.', start);
      }
      var ch = this.src.charAt(this.pos);
      var code = this.src.charCodeAt(this.pos);
      if (ch === '"') {
        this.pos++;
        if (!isKey) this.stats.strings++;
        return { type: 'string', value: out };
      }
      if (ch === '\\') {
        var escPos = this.pos;
        this.pos++;
        if (this.pos >= this.len) {
          this.fail('INVALID_ESCAPE', '이스케이프 시퀀스가 완성되지 않았습니다. 문자열이 닫히지 않았습니다.', escPos);
        }
        var e = this.src.charAt(this.pos);
        if (e === '"' || e === '\\' || e === '/') { out += e; this.pos++; }
        else if (e === 'b') { out += '\b'; this.pos++; }
        else if (e === 'f') { out += '\f'; this.pos++; }
        else if (e === 'n') { out += '\n'; this.pos++; }
        else if (e === 'r') { out += '\r'; this.pos++; }
        else if (e === 't') { out += '\t'; this.pos++; }
        else if (e === 'u') {
          var hex = this.src.substr(this.pos + 1, 4);
          if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) {
            this.fail('INVALID_UNICODE_ESCAPE', "\\u 뒤에는 16진수 4자리가 와야 합니다. (예: \\u0041)", escPos);
          }
          out += String.fromCharCode(parseInt(hex, 16));
          this.pos += 5;
        } else {
          this.fail('INVALID_ESCAPE', "올바르지 않은 이스케이프 시퀀스입니다: '\\" + printableChar(e) + "'. \\\" \\\\ \\/ \\b \\f \\n \\r \\t \\uXXXX 만 쓸 수 있습니다.", escPos);
        }
        continue;
      }
      if (code < 0x20) {
        this.fail('CONTROL_CHAR_IN_STRING', '문자열 안에 이스케이프되지 않은 제어 문자(줄바꿈·탭 등)가 있습니다. 줄바꿈은 \\n, 탭은 \\t처럼 이스케이프해서 적으세요.', this.pos);
      }
      out += ch;
      this.pos++;
    }
  };

  Parser.prototype.parseNumber = function (path) {
    var start = this.pos;
    if (this.src.charAt(this.pos) === '-') {
      this.pos++;
      if (this.pos >= this.len) {
        this.fail('INVALID_NUMBER', "숫자 형식이 올바르지 않습니다. '-' 뒤에 숫자가 필요합니다.", this.pos);
      }
      var afterMinus = this.src.charAt(this.pos);
      if (afterMinus < '0' || afterMinus > '9') {
        this.fail('INVALID_NUMBER', "'-' 뒤에는 숫자가 와야 합니다. 예상하지 못한 문자: '" + printableChar(afterMinus) + "'", this.pos);
      }
    }
    var ch = this.src.charAt(this.pos);
    if (ch === '0') {
      this.pos++;
      var afterZero = this.src.charAt(this.pos);
      if (afterZero >= '0' && afterZero <= '9') {
        this.fail('LEADING_ZERO', '숫자 앞에는 불필요한 0을 붙일 수 없습니다. (예: 01 → 1)', this.pos);
      }
      if (afterZero === 'x' || afterZero === 'X') {
        this.fail('INVALID_NUMBER', '16진수(0x…) 표기는 JSON 숫자가 아닙니다.', this.pos);
      }
    } else if (ch >= '1' && ch <= '9') {
      while (this.pos < this.len) {
        var d = this.src.charAt(this.pos);
        if (d < '0' || d > '9') break;
        this.pos++;
      }
    } else {
      this.fail('INVALID_NUMBER', "숫자가 와야 할 자리에 예상하지 못한 문자 '" + printableChar(ch) + "'가 있습니다.", this.pos);
    }
    var isFloat = false;
    if (this.src.charAt(this.pos) === '.') {
      isFloat = true;
      var dotPos = this.pos;
      this.pos++;
      var frac = this.src.charAt(this.pos);
      if (frac < '0' || frac > '9') {
        this.fail('INVALID_NUMBER', '소수점(.) 뒤에는 숫자가 필요합니다. (예: 1.5)', dotPos);
      }
      while (this.pos < this.len) {
        var fd = this.src.charAt(this.pos);
        if (fd < '0' || fd > '9') break;
        this.pos++;
      }
    }
    var expCh = this.src.charAt(this.pos);
    if (expCh === 'e' || expCh === 'E') {
      isFloat = true;
      var ePos = this.pos;
      this.pos++;
      var signCh = this.src.charAt(this.pos);
      if (signCh === '+' || signCh === '-') this.pos++;
      var expDigit = this.src.charAt(this.pos);
      if (expDigit < '0' || expDigit > '9') {
        this.fail('INVALID_NUMBER', '지수 표기(e) 뒤에는 숫자가 필요합니다. (예: 1e10, 1.5e-3)', ePos);
      }
      while (this.pos < this.len) {
        var ed = this.src.charAt(this.pos);
        if (ed < '0' || ed > '9') break;
        this.pos++;
      }
    }
    var raw = this.src.slice(start, this.pos);
    this.stats.numbers++;
    var node = { type: 'number', raw: raw, isFloat: isFloat, unsafeInt: false, precisionFloat: false };
    if (!isFloat) {
      if (isUnsafeIntegerToken(raw)) {
        node.unsafeInt = true;
        var lc = this.positionOf(start);
        this.warnings.push({
          type: 'unsafe-integer',
          path: path,
          raw: raw,
          line: lc.line,
          column: lc.column,
          suggestion: '"' + raw + '"',
          message: '안전한 정수 범위(±' + addThousands(MAX_SAFE_TEXT) + ')를 넘는 정수입니다. JavaScript 숫자(Number)로 바꾸면 반올림되어 값이 달라질 수 있으니 원본 숫자를 문자열로 유지하세요.'
        });
      }
    } else {
      var num = Number(raw);
      var canonRaw = canonicalDecimal(raw);
      if (!isFinite(num)) {
        node.precisionFloat = true;
        var lcInf = this.positionOf(start);
        this.warnings.push({
          type: 'precision-float',
          path: path,
          raw: raw,
          line: lcInf.line,
          column: lcInf.column,
          message: '숫자 범위를 넘어 JavaScript에서는 Infinity로 처리되는 소수입니다. 정확한 값이 필요하면 원본 숫자를 문자열로 유지하세요.'
        });
      } else {
        var canonNum = canonicalDecimal(String(num));
        var sig = significantDigitCount(raw);
        if (canonRaw !== canonNum && (sig > 15 || num === 0)) {
          node.precisionFloat = true;
          var lcF = this.positionOf(start);
          var fmsg = num === 0
            ? '0으로 반올림되는 아주 작은 소수입니다(변환 결과: 0). 정확한 값이 필요하면 원본 숫자를 문자열로 유지하세요.'
            : '유효 숫자가 15자리를 넘고 JavaScript 부동소수점으로 바꾸면 값이 달라지는 소수입니다(변환 결과: ' + String(num) + '). 정확한 값이 필요하면 원본 숫자를 문자열로 유지하세요.';
          this.warnings.push({
            type: 'precision-float',
            path: path,
            raw: raw,
            line: lcF.line,
            column: lcF.column,
            message: fmsg
          });
        }
      }
    }
    return node;
  };

  function addThousands(digits) {
    return String(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  Parser.prototype.enter = function () {
    this.depth++;
    if (this.depth > MAX_DEPTH) {
      this.fail('MAX_DEPTH', '중첩 깊이가 너무 깊습니다. 이 도구는 최대 ' + MAX_DEPTH + '단계까지 검사합니다.', this.pos);
    }
    if (this.depth > this.stats.maxDepth) this.stats.maxDepth = this.depth;
  };

  Parser.prototype.parseObject = function (path) {
    this.pos++; /* { */
    this.enter();
    this.stats.objects++;
    var entries = [];
    var seen = Object.create(null);
    this.skipWs();
    if (this.pos < this.len && this.src.charAt(this.pos) === '}') {
      this.pos++;
      this.depth--;
      return { type: 'object', entries: entries };
    }
    while (true) {
      this.skipWs();
      if (this.pos >= this.len) {
        this.fail('UNEXPECTED_EOF', "객체가 닫히지 않았습니다. '}'가 필요합니다.", this.pos);
      }
      var ch = this.src.charAt(this.pos);
      if (ch === '}') {
        this.fail('TRAILING_COMMA', '마지막 쉼표(,) 뒤에 키가 필요합니다. JSON에서는 마지막 쉼표를 허용하지 않습니다.', this.pos);
      }
      if (ch === ',') {
        this.fail('UNEXPECTED_TOKEN', "키가 와야 할 자리에 쉼표(,)가 있습니다. 예: {\"a\": 1, \"b\": 2}", this.pos);
      }
      if (ch === '/') {
        this.fail('COMMENT_NOT_ALLOWED', 'JSON에는 주석(// 또는 /* */)이 허용되지 않습니다. 주석을 지우고 다시 시도하세요.', this.pos);
      }
      if (ch === ']') {
        this.fail('UNEXPECTED_TOKEN', "객체 안에서 닫는 대괄호(])가 나왔습니다. '}'가 필요합니다.", this.pos);
      }
      if (ch === "'") {
        this.fail('SINGLE_QUOTE', "작은따옴표(')는 JSON 문자열로 허용되지 않습니다. 객체의 키는 큰따옴표(\")로 감싸야 합니다.", this.pos);
      }
      if (ch !== '"') {
        var bare = this.readBareKey(this.pos);
        this.fail('UNQUOTED_KEY', "객체의 키는 큰따옴표(\")로 감싸야 합니다. 따옴표가 없는 키: '" + (bare || ch) + "'", this.pos);
      }
      var keyStart = this.pos;
      var keyNode = this.parseString(true);
      var key = keyNode.value;
      this.skipWs();
      if (this.pos >= this.len) {
        this.fail('UNEXPECTED_EOF', "키 뒤에 콜론(:)이 필요합니다. 객체가 닫히지 않았습니다.", this.pos);
      }
      if (this.src.charAt(this.pos) !== ':') {
        this.fail('MISSING_COLON', '키 뒤에 콜론(:)이 필요합니다. 예상하지 못한 문자: \'' + printableChar(this.src.charAt(this.pos)) + "'", this.pos);
      }
      this.pos++; /* : */
      var fullPath = joinKeyPath(path, key);
      if (seen[key] !== undefined) {
        var prev = seen[key];
        if (prev.line === undefined) {
          var firstPos = this.positionOf(prev.offset);
          prev.line = firstPos.line;
          prev.column = firstPos.column;
        }
        var kpos = this.positionOf(keyStart);
        this.warnings.push({
          type: 'duplicate-key',
          key: key,
          path: fullPath,
          line: kpos.line,
          column: kpos.column,
          firstLine: prev.line,
          firstColumn: prev.column,
          occurrence: prev.count + 1,
          message: '중복 키 "' + key + '": 같은 객체에서 ' + (prev.count + 1) + '번째로 나타났습니다(첫 번째: ' + prev.line + '줄 ' + prev.column + '열). 일반적인 JSON 파서는 마지막 값만 남기므로 의도한 키인지 확인하세요.'
        });
        prev.count++;
      } else {
        seen[key] = { offset: keyStart, count: 1 };
      }
      var value = this.parseValue(fullPath);
      entries.push({ key: key, value: value });
      this.stats.keys++;
      this.skipWs();
      if (this.pos >= this.len) {
        this.fail('UNEXPECTED_EOF', "객체가 닫히지 않았습니다. '}'가 필요합니다.", this.pos);
      }
      ch = this.src.charAt(this.pos);
      if (ch === ',') {
        this.pos++;
        this.skipWs();
        if (this.pos >= this.len) {
          this.fail('UNEXPECTED_EOF', "쉼표(,) 뒤에 키가 필요합니다. 객체가 닫히지 않았습니다.", this.pos);
        }
        if (this.src.charAt(this.pos) === '}') {
          this.fail('TRAILING_COMMA', '마지막 쉼표(,) 뒤에 키가 필요합니다. JSON에서는 마지막 쉼표를 허용하지 않습니다.', this.pos);
        }
        continue;
      }
      if (ch === '}') {
        this.pos++;
        break;
      }
      if (ch === '/') {
        this.fail('COMMENT_NOT_ALLOWED', 'JSON에는 주석(// 또는 /* */)이 허용되지 않습니다. 주석을 지우고 다시 시도하세요.', this.pos);
      }
      if (ch === '"' || ch === "'" || ch === '}' || ch === '{' || ch === '[') {
        this.fail('MISSING_COMMA', "이전 값 뒤에 쉼표(,)가 필요합니다. 예상하지 못한 문자: '" + printableChar(ch) + "'", this.pos);
      }
      this.fail('MISSING_COMMA', "값 뒤에 쉼표(,) 또는 닫는 중괄호(})가 필요합니다. 예상하지 못한 문자: '" + printableChar(ch) + "'", this.pos);
    }
    this.depth--;
    return { type: 'object', entries: entries };
  };

  Parser.prototype.readBareKey = function (start) {
    var i = start;
    while (i < this.len) {
      var c = this.src.charAt(i);
      if (isWsCode(this.src.charCodeAt(i)) || c === ':' || c === ',' || c === '}' || c === '{' || c === '[' || c === ']') break;
      i++;
    }
    return this.src.slice(start, i);
  };

  Parser.prototype.parseArray = function (path) {
    this.pos++; /* [ */
    this.enter();
    this.stats.arrays++;
    var items = [];
    this.skipWs();
    if (this.pos < this.len && this.src.charAt(this.pos) === ']') {
      this.pos++;
      this.depth--;
      return { type: 'array', items: items };
    }
    var index = 0;
    while (true) {
      var item = this.parseValue(joinIndexPath(path, index));
      items.push(item);
      index++;
      this.skipWs();
      if (this.pos >= this.len) {
        this.fail('UNEXPECTED_EOF', "배열이 닫히지 않았습니다. ']'가 필요합니다.", this.pos);
      }
      var ch = this.src.charAt(this.pos);
      if (ch === ',') {
        this.pos++;
        this.skipWs();
        if (this.pos >= this.len) {
          this.fail('UNEXPECTED_EOF', "쉼표(,) 뒤에 값이 필요합니다. 배열이 닫히지 않았습니다.", this.pos);
        }
        if (this.src.charAt(this.pos) === ']') {
          this.fail('TRAILING_COMMA', '마지막 쉼표(,) 뒤에 값이 필요합니다. JSON에서는 마지막 쉼표를 허용하지 않습니다.', this.pos);
        }
        continue;
      }
      if (ch === ']') {
        this.pos++;
        break;
      }
      if (ch === '/') {
        this.fail('COMMENT_NOT_ALLOWED', 'JSON에는 주석(// 또는 /* */)이 허용되지 않습니다. 주석을 지우고 다시 시도하세요.', this.pos);
      }
      this.fail('MISSING_COMMA', "값 뒤에 쉼표(,) 또는 닫는 대괄호(])가 필요합니다. 예상하지 못한 문자: '" + printableChar(ch) + "'", this.pos);
    }
    this.depth--;
    return { type: 'array', items: items };
  };

  /* ── 결과 조립 ────────────────────────────────────────────────────── */

  function buildStats(src, starts, counters) {
    var nodes = counters.objects + counters.arrays + counters.strings + counters.numbers + counters.booleans + counters.nulls;
    return {
      chars: codePointLength(src),
      bytes: utf8ByteLength(src),
      lines: src.length === 0 ? 0 : starts.length,
      keys: counters.keys,
      maxDepth: counters.maxDepth,
      objects: counters.objects,
      arrays: counters.arrays,
      strings: counters.strings,
      numbers: counters.numbers,
      booleans: counters.booleans,
      nulls: counters.nulls,
      nodes: nodes
    };
  }

  /* JSON.parse 성공 여부(교차 확인용). 맨 앞 BOM 은 제거하고 파싱한다. */
  function nativeParse(src) {
    var s = src.charCodeAt(0) === 0xFEFF ? src.slice(1) : src;
    try {
      return { ok: true, value: JSON.parse(s), error: null };
    } catch (e) {
      return { ok: false, value: undefined, error: String(e && e.message || e) };
    }
  }

  /* 단일 패스 스캔. 입력이 유효하면 ok:true + 구문 트리 + 통계 + 경고,
     문법 오류가 있으면 ok:false + { code, message, line, column, excerpt, caret }. */
  function scan(text) {
    var src = text == null ? '' : String(text);
    var parser = new Parser(src);
    var tree = null;
    try {
      parser.skipWs();
      if (parser.pos >= parser.len) {
        parser.fail('EMPTY_INPUT', '입력이 비어 있습니다. JSON을 붙여넣어 주세요.', 0);
      }
      tree = parser.parseValue('$');
      parser.skipWs();
      if (parser.pos < parser.len) {
        if (src.charAt(parser.pos) === '/') {
          parser.fail('COMMENT_NOT_ALLOWED', 'JSON에는 주석(// 또는 /* */)이 허용되지 않습니다. 주석을 지우고 다시 시도하세요.', parser.pos);
        }
        parser.fail('TRAILING_CHARACTERS',
          "JSON 값 뒤에 예상하지 못한 문자가 있습니다: '" + printableChar(src.charAt(parser.pos)) + "'. 값은 하나만 있어야 합니다.",
          parser.pos);
      }
    } catch (e) {
      if (!e || e.__jsonScan !== true) throw e;
      var pos = Math.max(0, Math.min(e.offset == null ? 0 : e.offset, src.length));
      var lc = lineColAt(src, parser.starts, pos);
      var ex = makeExcerpt(src, parser.starts, lc.line, pos);
      return {
        ok: false,
        error: {
          code: e.code,
          label: ERROR_LABELS[e.code] || '문법 오류',
          message: e.message,
          line: lc.line,
          column: lc.column,
          offset: pos,
          lineText: ex.lineText,
          excerpt: ex.excerpt,
          caret: ex.caret
        },
        warnings: parser.warnings.slice(),
        stats: buildStats(src, parser.starts, parser.stats),
        tree: null,
        value: undefined,
        native: null
      };
    }
    var np = nativeParse(src);
    return {
      ok: true,
      error: null,
      warnings: parser.warnings.slice(),
      stats: buildStats(src, parser.starts, parser.stats),
      tree: tree,
      value: np.value,
      native: { ok: np.ok, error: np.error }
    };
  }

  function validate(text) {
    return scan(text);
  }

  /* ── 정렬·압축 (구문 트리 직렬화, 원본 숫자 토큰 보존) ───────────── */

  function normalizeIndent(opt) {
    if (opt === 4 || opt === '4' || opt === '4spaces' || opt === 'four') return { key: '4', unit: '    ', label: '4칸 들여쓰기' };
    if (opt === 'tab' || opt === '\t' || opt === 'tabs' || opt === 'tab1') return { key: 'tab', unit: '\t', label: '탭 들여쓰기' };
    return { key: '2', unit: '  ', label: '2칸 들여쓰기' };
  }

  function repeatUnit(unit, depth) {
    var s = '';
    for (var i = 0; i < depth; i++) s += unit;
    return s;
  }

  function serializeNode(node, unit, depth, minifyMode) {
    if (node.type === 'object') {
      if (node.entries.length === 0) return '{}';
      var oparts = [];
      for (var i = 0; i < node.entries.length; i++) {
        var e = node.entries[i];
        var k = JSON.stringify(e.key);
        if (minifyMode) oparts.push(k + ':' + serializeNode(e.value, unit, 0, true));
        else oparts.push(repeatUnit(unit, depth + 1) + k + ': ' + serializeNode(e.value, unit, depth + 1, false));
      }
      if (minifyMode) return '{' + oparts.join(',') + '}';
      return '{\n' + oparts.join(',\n') + '\n' + repeatUnit(unit, depth) + '}';
    }
    if (node.type === 'array') {
      if (node.items.length === 0) return '[]';
      var iparts = [];
      for (var j = 0; j < node.items.length; j++) {
        if (minifyMode) iparts.push(serializeNode(node.items[j], unit, 0, true));
        else iparts.push(repeatUnit(unit, depth + 1) + serializeNode(node.items[j], unit, depth + 1, false));
      }
      if (minifyMode) return '[' + iparts.join(',') + ']';
      return '[\n' + iparts.join(',\n') + '\n' + repeatUnit(unit, depth) + ']';
    }
    if (node.type === 'string') return JSON.stringify(node.value);
    if (node.type === 'number') return node.raw; /* 원본 숫자 토큰 그대로 보존 */
    if (node.type === 'boolean') return node.value ? 'true' : 'false';
    return 'null';
  }

  /* JSON 텍스트를 정렬. indent: 2 | 4 | 'tab' (기본 2칸). */
  function format(text, indent) {
    var res = scan(text);
    var ind = normalizeIndent(indent);
    if (!res.ok) {
      return { ok: false, error: res.error, warnings: res.warnings, stats: res.stats, output: '', tree: null, value: undefined, indent: ind.key };
    }
    var output = serializeNode(res.tree, ind.unit, 0, false);
    return {
      ok: true, error: null, warnings: res.warnings, stats: res.stats,
      output: output, tree: res.tree, value: res.value, indent: ind.key, indentLabel: ind.label
    };
  }

  /* JSON 텍스트를 압축(minify). 공백·줄바꿈을 모두 제거한다. */
  function minify(text) {
    var res = scan(text);
    if (!res.ok) {
      return { ok: false, error: res.error, warnings: res.warnings, stats: res.stats, output: '', tree: null, value: undefined };
    }
    var output = serializeNode(res.tree, '', 0, true);
    return {
      ok: true, error: null, warnings: res.warnings, stats: res.stats,
      output: output, tree: res.tree, value: res.value
    };
  }

  return {
    LIMITS: { maxSafeInteger: MAX_SAFE_TEXT, maxDepth: MAX_DEPTH },
    ERROR_LABELS: ERROR_LABELS,
    SAMPLES: SAMPLES,
    getSample: getSample,
    scan: scan,
    validate: validate,
    format: format,
    minify: minify,
    normalizeIndent: normalizeIndent,
    joinKeyPath: joinKeyPath,
    joinIndexPath: joinIndexPath,
    isUnsafeIntegerToken: isUnsafeIntegerToken,
    canonicalDecimal: canonicalDecimal,
    significantDigitCount: significantDigitCount,
    codePointLength: codePointLength,
    utf8ByteLength: utf8ByteLength,
    computeLineStarts: computeLineStarts
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = JsonCore;
