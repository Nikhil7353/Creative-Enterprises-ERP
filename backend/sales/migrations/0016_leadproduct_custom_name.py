from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("sales", "0015_quotation_template"),
    ]

    operations = [
        migrations.AddField(
            model_name="leadproduct",
            name="custom_name",
            field=models.CharField(blank=True, max_length=200),
        ),
    ]
