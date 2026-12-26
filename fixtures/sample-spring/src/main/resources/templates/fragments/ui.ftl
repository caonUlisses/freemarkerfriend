<#-- Componentes reutilizáveis do projeto. -->
<#macro badge text kind="info">
  <span class="badge badge-${kind}">${text?html}</span>
</#macro>

<#macro card title>
  <section class="card">
    <header>${title?html}</header>
    <div class="card-body">
      <#nested>
    </div>
  </section>
</#macro>

<#function initials name>
  <#return name?split(" ")?map(w -> w?first)?join("")?upper_case>
</#function>
