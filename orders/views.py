from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm
from django.forms import modelform_factory
from django.shortcuts import get_object_or_404, redirect, render

from .models import Order
from .research import study

OrderForm = modelform_factory(Order, fields=('tier','asset','horizon','question'))


def signup(request):
    form = UserCreationForm(request.POST if request.method == 'POST' else None)
    if request.method == 'POST' and form.is_valid():
        login(request, form.save())
        return redirect('desk')
    return render(request,'form.html',{'form':form,'title':'Tạo tài khoản'})


@login_required
def desk(request):
    form = OrderForm(request.POST if request.method == 'POST' else None)
    if request.method == 'POST' and form.is_valid():
        order = form.save(commit=False)
        order.customer = request.user
        order.save()
        return redirect('detail',pk=order.pk)
    return render(request,'desk.html',{'form':form,'orders':Order.objects.filter(customer=request.user).order_by('-id')})


@login_required
def detail(request,pk):
    order = get_object_or_404(Order,pk=pk,customer=request.user)
    return render(request,'detail.html',{'order':order,'metrics':study(order.prices) if order.published else None})

@login_required
def accept(request,pk):
    from django.http import HttpResponseBadRequest, HttpResponseNotAllowed
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    order = get_object_or_404(Order, pk=pk, customer=request.user)
    amount = request.POST.get('quote','')
    if not order.quote_vnd or str(order.quote_vnd) != amount:
        return HttpResponseBadRequest('Báo giá đã thay đổi. Vui lòng tải lại đơn.')
    updated = Order.objects.filter(pk=pk, quote_vnd=order.quote_vnd).update(accepted=True)
    if not updated:
        return HttpResponseBadRequest('Vui lòng kiểm tra lại báo giá.')
    return redirect('detail',pk=pk)
