<#-- O controller FormController mapeia a view "users/profile" (ModelAndView). -->
<h1>Perfil de ${profile.name?html}</h1>
<#if editing>
  <p>Modo de edição ativo.</p>
</#if>
