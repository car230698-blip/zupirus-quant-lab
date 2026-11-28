"""Generate a reproducible daily-close study from analyst-supplied observations."""
import csv
import io
import math
import statistics
from datetime import date, timedelta

from django.core.exceptions import ValidationError


def study(raw):
    try:
        rows = list(csv.DictReader(io.StringIO(raw.strip())))
        if not 21 <= len(rows) <= 5000:
            raise ValueError
        dates = [date.fromisoformat(row['date']) for row in rows]
        closes = [float(row['close']) for row in rows]
        if any(not math.isfinite(x) or x <= 0 for x in closes):
            raise ValueError
        if dates != sorted(set(dates)) or dates[-1] > date.today():
            raise ValueError
        if any(b-a > timedelta(days=7) for a,b in zip(dates,dates[1:])):
            raise ValueError
        returns = [math.log(b)-math.log(a) for a,b in zip(closes, closes[1:])]
        change = math.expm1(sum(returns[-20:]))
        volatility = statistics.stdev(returns[-20:]) * math.sqrt(252)
    except (KeyError, TypeError, ValueError, OverflowError, csv.Error) as exc:
        raise ValidationError('CSV cần 21–5000 phiên theo thứ tự ngày tăng dần, cột date,close và giá dương hữu hạn. Kiểm tra khoảng trống dữ liệu.') from exc
    return (f'Mẫu từ {dates[0]} đến {dates[-1]} · {len(rows)} phiên.\n'
            f'Lợi suất 20 phiên cuối: {change:.2%}.\n'
            f'Biến động năm hóa: {volatility:.2%} (độ lệch chuẩn mẫu của lợi suất log 20 phiên × √252).\n'
            f'Vùng giá đóng cửa 20 phiên: {min(closes[-20:]):g} – {max(closes[-20:]):g}.')
