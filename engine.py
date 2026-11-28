"""Auditable research workflow. All prices and assessments are supplied as of the event."""
import math
import statistics
from datetime import datetime, timezone
from urllib.parse import urlsplit

ROLES = ('Điều phối', 'Xác minh nguồn', 'Vĩ mô liên thị trường', 'Định lượng', 'Phản biện', 'Theo dõi')


def instant(value):
    stamp = datetime.fromisoformat(value)
    if stamp.tzinfo is None:
        raise ValueError('Ngày giờ cần có múi giờ.')
    return stamp.astimezone(timezone.utc)


def price(value):
    number = float(value)
    if not math.isfinite(number) or not 0 < number < 1e10:
        raise ValueError('Giá không hợp lệ.')
    return number


def analyze(event):
    for key in ('title','asset','hypothesis','alternative','event_id'):
        if not isinstance(event[key], str) or not event[key].strip():
            raise ValueError(key)
    start, end = instant(event['asof']), instant(event['expires'])
    if start >= end:
        raise ValueError('Hạn theo dõi cần sau thời điểm phân tích.')
    sources = event['sources']
    for item in sources:
        url = urlsplit(item['url'])
        if url.scheme != 'https' or not url.hostname or instant(item['published']) > start:
            raise ValueError('Nguồn hoặc thời gian nguồn không hợp lệ.')
    bars = event['bars']
    stamps = [instant(row['time']) for row in bars]
    if not 21 <= len(bars) <= 5000 or stamps != sorted(set(stamps)) or stamps[-1] > start:
        raise ValueError('Cần 21–5000 quan sát theo thứ tự thời gian.')
    values = [price(row['close']) for row in bars]
    history, last = values[-21:-1], values[-1]
    low, high = min(history), max(history)
    returns = [math.log(b/a) for a,b in zip(values[-21:-1],values[-20:])]
    sigma = statistics.stdev(returns)
    direction = event['bias']
    if direction not in ('up','down'):
        raise ValueError('bias: up/down')
    trigger = high if direction == 'up' else low
    step = max(last*sigma, (high-low)/4)
    sign = 1 if direction == 'up' else -1
    target, stop = trigger+2*step*sign, trigger-step*sign
    domains = {urlsplit(s['url']).hostname for s in sources}
    ready = len(domains)>=2 and step>0 and last <= high and last >= low and min(target,stop)>0
    state = 'watch' if ready else 'review'
    notes = [
        f"{event['asset']} · {event['title']}",
        f'{len(domains)} tên miền nguồn. Thời điểm công bố đã được đối chiếu.',
        event['hypothesis'],
        f'{len(values)} quan sát. Biên 20 phiên trước: {low:,.2f} – {high:,.2f}. Độ lệch chuẩn lợi suất log: {sigma:.2%}.',
        event['alternative'],
        'Theo dõi giá đóng cửa vượt ngưỡng.' if ready else 'Giữ lại để rà soát chất lượng nguồn hoặc vùng giá.',
    ]
    return dict(state=state,trigger=trigger,target=target,stop=stop,last=last,
                time=event['asof'],notes=notes,vol=sigma)


def observe(event, result, time, close):
    stamp, value = instant(time), price(close)
    if stamp <= instant(result['time']):
        raise ValueError('Quan sát phải mới hơn lần cập nhật cuối.')
    state = result['state']
    if state not in ('watch','active'):
        raise ValueError('Hồ sơ đã đóng hoặc đang rà soát.')
    sign = 1 if event['bias']=='up' else -1
    if stamp > instant(event['expires']):
        state = 'expired'
    elif state == 'watch' and sign*(value-result['target']) >= 0:
        state = 'missed'
    elif state == 'watch' and sign*(value-result['trigger']) > 0:
        state = 'active'
    elif state == 'active':
        if sign*(value-result['target']) >= 0:
            state = 'target'
        elif sign*(value-result['stop']) <= 0:
            state = 'invalid'
    return dict(result,state=state,last=value,time=time)
