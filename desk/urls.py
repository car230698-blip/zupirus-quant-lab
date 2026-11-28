from django.contrib import admin
from django.contrib.auth.views import LoginView, LogoutView
from django.urls import path
from django.views.generic import TemplateView
from orders import views

urlpatterns = [
    path('',TemplateView.as_view(template_name='home.html')),
    path('admin/',admin.site.urls),
    path('login/',LoginView.as_view(template_name='form.html',extra_context={'title':'Đăng nhập'}),name='login'),
    path('logout/',LogoutView.as_view(),name='logout'),
    path('signup/',views.signup,name='signup'),
    path('desk/',views.desk,name='desk'),
    path('orders/<int:pk>/accept/',views.accept,name='accept'),
    path('orders/<int:pk>/',views.detail,name='detail'),
]
