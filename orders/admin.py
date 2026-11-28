from django.contrib import admin
from .models import Order


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    list_display = ('id','asset','tier','customer','created','published')
    list_filter = ('tier','published')
    readonly_fields = ('customer','tier','asset','question','horizon','created')

    def has_add_permission(self, request):
        return False

    def get_readonly_fields(self, request, obj=None):
        fields = super().get_readonly_fields(request,obj)
        return fields + ('quote_vnd',) if obj and obj.accepted else fields

    def save_model(self, request, obj, form, change):
        if change:
            # Save only operator edits so a concurrent customer acceptance survives.
            from django.db import transaction
            from django.core.exceptions import PermissionDenied
            with transaction.atomic():
                current = Order.objects.select_for_update().get(pk=obj.pk)
                if current.accepted and 'quote_vnd' in form.changed_data:
                    raise PermissionDenied('Khách đã chấp thuận báo giá.')
                obj.save(update_fields=form.changed_data)
        else:
            super().save_model(request,obj,form,change)
