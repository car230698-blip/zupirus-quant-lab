from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.test import TestCase
from .models import Order
from .research import study


class ResearchFlow(TestCase):
    def test_order_to_private_report(self):
        owner = User.objects.create_user('owner')
        self.client.force_login(owner)
        self.client.post('/desk/', {'tier':'macro','asset':'XAU/USD','horizon':'6 tháng',
                                    'question':'Điều kiện phục hồi của vàng?'})
        order = Order.objects.get()
        order.quote_vnd = 2000000
        order.save()
        self.assertEqual(self.client.post(f'/orders/{order.pk}/accept/',{'quote':'1'}).status_code,400)
        self.client.post(f'/orders/{order.pk}/accept/',{'quote':'2000000'})
        order.refresh_from_db()
        self.assertTrue(order.accepted)
        order.published = True
        with self.assertRaises(ValidationError):
            order.full_clean()
        order.prices = 'date,close\n'+'\n'.join(f'2025-01-{i:02d},100' for i in range(1,22))
        order.source = 'https://example.org/prices'
        order.evidence = 'Nguồn thử nghiệm'
        order.scenarios = order.interpretation = 'Diễn giải thử nghiệm'
        order.full_clean()
        order.save()
        self.assertContains(self.client.get(f'/orders/{order.pk}/'),'0.00%')
        self.client.force_login(User.objects.create_user('another'))
        self.assertEqual(self.client.get(f'/orders/{order.pk}/').status_code,404)

    def test_incomplete_series(self):
        with self.assertRaises(ValidationError):
            study('date,close\n2025-01-01,12')
