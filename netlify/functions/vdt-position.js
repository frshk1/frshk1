// netlify/functions/vdt-position.js
// Серверная функция для получения последней записи "vdt position" пилота #614 с vdt.tg

const TARGET_URL = 'https://vdt.tg/?pilot=614';

function getMoscowParts(dateObj = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(dateObj);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return map;
}

function parseDateTimestamp(rawDate) {
  if (!rawDate) return 0;
  const s = String(rawDate).trim();
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10) - 1;
    let year = parseInt(dmy[3], 10);
    if (year < 100) year += 2000;
    return Date.UTC(year, month, day);
  }
  const ts = Date.parse(s);
  return Number.isNaN(ts) ? 0 : ts;
}

function stripTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLatestVdtPosition(html) {
  const candidates = [];

  // 1. Поиск по строкам HTML-таблиц (<tr>...</tr>)
  const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const clean = stripTags(tr);
    if (!clean) continue;
    const dateMatch = clean.match(/(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})/);
    const posMatch = clean.match(/(?:^|\s|#)(\d{1,4})(?:\s|$|место|pos)/i);
    if (dateMatch && posMatch) {
      candidates.push({
        position: `#${posMatch[1]}`,
        date: dateMatch[1],
        track: clean.slice(0, 80),
      });
    }
  }

  // 2. Поиск в JSON / встроенных данных страницы (если данные рендерятся из скрипта)
  if (candidates.length === 0) {
    const jsonLikeMatches = html.match(/\{[^{}]{10,300}\}/g) || [];
    for (const block of jsonLikeMatches) {
      const dateMatch = block.match(/(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})/);
      const posMatch = block.match(/"(?:pos|position|place|rank)"\s*:\s*"?#?(\d{1,4})"?/i);
      if (dateMatch && posMatch) {
        candidates.push({
          position: `#${posMatch[1]}`,
          date: dateMatch[1],
          track: 'vdt position',
        });
      }
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => parseDateTimestamp(b.date) - parseDateTimestamp(a.date));
  return candidates[0];
}

exports.handler = async function () {
  const msk = getMoscowParts(new Date());
  try {
    const response = await fetch(TARGET_URL, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; frshk1-vdt-sync/1.0)',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      },
    });

    if (!response.ok) {
      return {
        statusCode: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          ok: false,
          error: `vdt.tg returned HTTP ${response.status}`,
        }),
      };
    }

    const html = await response.text();
    const latest = extractLatestVdtPosition(html);

    if (!latest) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          ok: false,
          error: 'Не найдена таблица vdt position (возможно, сайт требует Telegram WebApp авторизацию)',
        }),
      };
    }

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
      body: JSON.stringify({
        ok: true,
        position: latest.position,
        date: latest.date,
        track: latest.track,
        syncedAtMsk: `${msk.day}.${msk.month}.${msk.year} ${msk.hour}:${msk.minute} МСК`,
      }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        ok: false,
        error: err.message || 'Server fetch failed',
      }),
    };
  }
};
