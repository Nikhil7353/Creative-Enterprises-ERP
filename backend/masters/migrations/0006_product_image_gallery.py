from django.db import migrations, models
import django.db.models.deletion


def copy_legacy_product_images(apps, schema_editor):
    Product = apps.get_model("masters", "Product")
    ProductImage = apps.get_model("masters", "ProductImage")
    for product in Product.objects.exclude(image="").exclude(image__isnull=True):
        ProductImage.objects.create(product=product, image=product.image.name)


class Migration(migrations.Migration):
    dependencies = [
        ("masters", "0005_product_image"),
    ]

    operations = [
        migrations.CreateModel(
            name="ProductImage",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("image", models.FileField(upload_to="products/")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "product",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="images",
                        to="masters.product",
                    ),
                ),
            ],
            options={"ordering": ["created_at", "id"]},
        ),
        migrations.RunPython(copy_legacy_product_images, migrations.RunPython.noop),
        migrations.RemoveField(
            model_name="product",
            name="image",
        ),
    ]
