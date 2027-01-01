# Made-up accounts and what the Mac's own Focus (src/focus.py, public tree) says of each: focus.test.js compares shared/focus.js with it. Seeded, so every run makes the same ones.
import json, sys, random
from datetime import datetime, timedelta, timezone
from src import focus
from src.ai import meanings
meanings.asks_to_book = lambda note: 'Booking link' in note   # the AI's answer on the Mac; the server reads it from the event
now = datetime(2027, 1, 1, 10, tzinfo=timezone.utc)
stages = ['Saved', 'Applied', 'Confirmation received', 'Screening', 'Interview scheduled', 'Interviewing', 'Offer', 'Rejected', 'Closed', 'Recruiter lead']
kinds = ['Reply received', 'Recruiter lead', 'Offer', 'Replied', 'Rejected', 'Confirmation received', 'Interview scheduled', 'Feedback received', 'Applied']
def case(seed):
    r = random.Random(seed); when = lambda lo, hi: (now + timedelta(hours=r.randint(lo, hi))).isoformat()
    rows, events, interviews = [], [], []
    for n in range(r.randint(1, 5)):
        i = f'app{seed}x{n}'
        row = {'id': i, 'title': 'Made-up Engineer', 'company': r.choice([f'Quarry{n}', f'Harbor{n}', '']), 'via': r.choice(['', 'Agency']), 'contact': '', 'stage': r.choice(stages),
               'url': r.choice([f'https://example.com/{i}', 'https://www.linkedin.com/messaging/thread/1', ''])}
        if r.random() < .4: row['next_interview'] = when(-200, 500)
        rows.append(row)
        for m in range(r.randint(0, 4)):
            events.append({'id': f'{i}e{m}', 'app_id': i, 'kind': r.choice(kinds), 'at': when(-900, 0), 'note': r.choice(['', 'They wrote', 'Booking link: https://example.com/book.']),
                           'source_id': r.choice(['m1', 'paste:1', 'li:2', '']), 'source': r.choice(['Gmail', 'App', 'Backfill'])})
        if r.random() < .3: interviews.append({'id': i + 'i', 'app_id': i, 'at': when(-300, 0), 'overall': r.choice(['', 'good']), 'created_at': when(-100, 0)})
    return rows, events, interviews
out = []
for seed in range(int(sys.argv[1]), int(sys.argv[2])):
    rows, events, interviews = case(seed)
    items = focus.build(rows, events, interviews, now=now, gmail=True)['items']
    up = [{'kind': i['kind'], 'title': i['headline'], 'company': i['company'], 'line': i['job'], 'due': i['badge'], 'tone': i['tone'], 'button': i['link_label'], 'link': i['link'] if i['link'].startswith('https://') else '', 'job': i['job_url'] if i['job_url'].startswith('https://') else ''} for i in items if i['place'] == 'up_next']
    out.append({'applications': rows, 'events': events, 'interviews': interviews, 'mac': up[:20]})
print(json.dumps({'now': now.isoformat(), 'cases': out}))
