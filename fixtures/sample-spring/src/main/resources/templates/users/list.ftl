<#import "../fragments/ui.ftl" as ui>
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Users · ${siteName}</title>
</head>
<body>
  <h1>Users</h1>

  <#if filter.active>
    <p>Active filter: ${filter.query?html}</p>
  </#if>

  <#list users as user>
    <@ui.card title=user.name>
      <strong>${user.name?upper_case}</strong> (${ui.initials(user.name)})
      <@ui.badge text=user.email kind="muted"/>
      <p>${user.address.city} — ${user.address.country}</p>
    </@ui.card>
  </#list>
</body>
</html>
