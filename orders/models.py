from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models

from .research import study


class Order(models.Model):
    TIERS = [('technical', 'Kỹ thuật ngoại hối'), ('macro', 'Vĩ mô và địa chính trị')]
    customer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    tier = models.CharField('Loại nghiên cứu', max_length=12, choices=TIERS)
    asset = models.CharField('Cặp tiền hoặc vàng', max_length=12, choices=[(x,x) for x in
        ('EUR/USD','GBP/USD','USD/JPY','AUD/USD','USD/CAD','USD/CHF','NZD/USD','XAU/USD')])
    horizon = models.CharField('Chân trời nghiên cứu', max_length=80)
    question = models.TextField('Câu hỏi của khách', max_length=4000)
    created = models.DateTimeField(auto_now_add=True)
    quote_vnd = models.PositiveBigIntegerField('Báo giá (VND)', null=True, blank=True)
    accepted = models.BooleanField(default=False, editable=False)
    source = models.URLField('Nguồn chuỗi giá', blank=True)
    prices = models.TextField('Giá đóng cửa theo phiên (CSV date,close)', blank=True)
    evidence = models.TextField('Sự kiện, thời điểm, nguồn và biến gây nhiễu', blank=True)
    interpretation = models.TextField('Diễn giải và giới hạn mẫu', blank=True)
    scenarios = models.TextField('Kịch bản, điều kiện xác nhận và bác bỏ', blank=True)
    published = models.BooleanField('Giao báo cáo cho khách', default=False)

    def clean(self):
        if self.quote_vnd == 0:
            raise ValidationError({'quote_vnd':'Báo giá phải lớn hơn 0.'})
        if self.published and not self.accepted:
            raise ValidationError('Khách cần chấp thuận báo giá trước khi giao.')
        if self.prices:
            study(self.prices)
        if self.published:
            required = ['source','prices','interpretation','scenarios']
            if self.tier == 'macro':
                required.append('evidence')
            missing = {field:'Cần hoàn tất trước khi giao.' for field in required
                       if not getattr(self,field).strip()}
            if missing:
                raise ValidationError(missing)

    def __str__(self):
        return f'#{self.pk} · {self.asset}'
