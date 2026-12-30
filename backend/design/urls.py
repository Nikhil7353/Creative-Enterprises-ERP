from django.urls import path, re_path

from . import api, tasks_api

urlpatterns = [
    path("dashboard/", api.DashboardView.as_view()),
    path("designers/", api.DesignersView.as_view()),
    path("jobs/", api.JobsView.as_view()),
    path("won-leads/", api.WonLeadsView.as_view()),
    path("jobs/<int:pk>/", api.JobView.as_view()),
    path("jobs/<int:pk>/start/", api.JobStartView.as_view()),
    path("jobs/<int:pk>/skip/", api.JobSkipView.as_view()),
    path("jobs/<int:pk>/files/", api.JobFilesView.as_view()),
    path("jobs/<int:pk>/revisions/", api.RevisionsView.as_view()),
    path("jobs/<int:pk>/bom/", api.JobBomView.as_view()),
    path("jobs/<int:pk>/calculate/", api.CalculateView.as_view()),
    path("files/<int:pk>/", api.FileView.as_view()),
    path("drawings/", api.DrawingsView.as_view()),
    re_path(r"^revisions/(?P<pk>\d+)/(?P<action>submit|take_back|approve|send_back|customer)/$", api.RevisionActionView.as_view()),
    path("tasks/", tasks_api.TasksView.as_view()),
    path("tasks/<int:pk>/", tasks_api.TaskView.as_view()),
    path("tasks/<int:pk>/comments/", tasks_api.TaskCommentView.as_view()),
    path("approvals/", api.ApprovalsView.as_view()),
    path("materials/", api.MaterialsView.as_view()),
    path("materials/<int:pk>/", api.MaterialView.as_view()),
    path("boms/", api.BomsView.as_view()),
    path("boms/<int:pk>/", api.BomView.as_view()),
    re_path(r"^boms/(?P<pk>\d+)/(?P<action>submit|take_back|approve|send_back)/$", api.BomActionView.as_view()),
]
