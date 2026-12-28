package com.example.demo.web;

import com.example.demo.model.UserForm;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.servlet.ModelAndView;

@Controller
public class FormController {

  @GetMapping("/profile")
  public ModelAndView profile(@ModelAttribute("profile") UserForm profile) {
    ModelAndView mav = new ModelAndView("users/profile");
    mav.addObject("editing", true);
    return mav;
  }

  @GetMapping("/help")
  public String help(Model model) {
    model.addAttribute("topics", new String[] { "macros", "spring.ftl" });
    return "help";
  }

  @GetMapping("/reports")
  public String reports() {
    return "reports/index";
  }
}
