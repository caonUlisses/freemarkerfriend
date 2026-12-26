<#import "/spring.ftl" as spring>
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Novo usuário</title>
</head>
<body>
  <h1>Novo usuário</h1>

  <form action="/users" method="post">
    <@spring.formInput "form.name" 'class="input"'/>
    <@spring.formInput "form.email" 'class="input" type="email"'/>
    <@spring.showErrors "<br>"/>
    <button type="submit">Salvar</button>
  </form>
</body>
</html>
