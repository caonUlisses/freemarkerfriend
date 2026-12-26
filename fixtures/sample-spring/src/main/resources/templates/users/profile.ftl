<#-- FormController maps the "users/profile" view (ModelAndView). -->
<h1>Profile of ${profile.name?html}</h1>
<#if editing>
  <p>Edit mode is active.</p>
</#if>
